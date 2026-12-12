import { createHmac } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';

export interface BillerInquiryRequest {
  fields: Record<string, string>;
}

export interface BillerPaymentRequest extends BillerInquiryRequest {
  reference: string;
  amount: string;
  signal?: AbortSignal;
}

export interface BillerInquiryResult {
  found: boolean;
  amount?: string;
  billerReference?: string;
  reason?: string;
}

export interface BillerPaymentResult {
  status: 'Completed' | 'Accepted' | 'Failed';
  billerReference?: string;
  reason?: string;
}

export interface BillerPaymentStatusRequest {
  reference: string;
  signal?: AbortSignal;
}

export interface BillerPaymentStatusResult {
  status: 'Completed' | 'Failed' | 'Pending' | 'NotFound' | 'Indeterminate';
  billerReference?: string;
  reason?: string;
}

export interface BillerAdapterStrategy {
  readonly supportsIdempotentSubmission: boolean;
  inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult>;
  pay(request: BillerPaymentRequest): Promise<BillerPaymentResult>;
  getPaymentStatus(
    request: BillerPaymentStatusRequest,
  ): Promise<BillerPaymentStatusResult>;
}

export class BillerTimeoutError extends Error {
  constructor(billerName: string) {
    super(`${billerName} did not respond before the timeout.`);
    this.name = 'BillerTimeoutError';
  }
}

export class BillerUnavailableError extends Error {
  constructor(billerName: string, message: string) {
    super(`${billerName} is unavailable: ${message}`);
    this.name = 'BillerUnavailableError';
  }
}

export class BillerConflictError extends Error {
  constructor(billerName: string) {
    super(`${billerName} rejected a conflicting payment reference.`);
    this.name = 'BillerConflictError';
  }
}

export class ElectroCoAdapter implements BillerAdapterStrategy {
  get supportsIdempotentSubmission(): boolean {
    return process.env['ELECTROCO_IDEMPOTENCY_CONFIRMED'] === 'true';
  }

  async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
    const body = JSON.stringify({
      meter_id: requiredField(request, 'meterNumber'),
    });
    const response = await signedJsonRequest(
      'ElectroCo',
      endpoint('ELECTROCO_BASE_URL', 'http://electroco:4100'),
      '/v2/inquiries',
      body,
    );
    const result = await readJson(response);
    if (result['status'] === 'not_found') {
      return { found: false, reason: 'No bill was found for this meter.' };
    }
    if (result['status'] !== 'found') {
      throw new BillerUnavailableError('ElectroCo', 'Unexpected inquiry response.');
    }
    return {
      found: true,
      amount: piastersToEgp(result['amount_piasters']),
      billerReference: optionalString(result['reference']),
    };
  }

  async pay(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
    const body = JSON.stringify({
      meter_id: requiredField(request, 'meterNumber'),
      amount_piasters: egpToPiasters(request.amount),
      reference: request.reference,
    });
    const response = await signedJsonRequest(
      'ElectroCo',
      endpoint('ELECTROCO_BASE_URL', 'http://electroco:4100'),
      '/v2/payments',
      body,
      request.signal,
    );
    return normalizePaymentResult(await readJson(response), 'ElectroCo');
  }

  async getPaymentStatus(
    request: BillerPaymentStatusRequest,
  ): Promise<BillerPaymentStatusResult> {
    const body = JSON.stringify({ reference: requiredReference(request) });
    const response = await signedJsonRequest(
      'ElectroCo',
      endpoint('ELECTROCO_BASE_URL', 'http://electroco:4100'),
      '/v2/payment-status',
      body,
      request.signal,
    );
    return readPaymentStatusJson(response, 'ElectroCo');
  }
}

export class AquaCoAdapter implements BillerAdapterStrategy {
  get supportsIdempotentSubmission(): boolean {
    return process.env['AQUACO_IDEMPOTENCY_CONFIRMED'] === 'true';
  }

  private readonly parser = new XMLParser({
    ignoreAttributes: true,
    parseTagValue: false,
    removeNSPrefix: true,
  });

  async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
    const xml = soapEnvelope(
      'Inquiry',
      `<WaterAccountNumber>${escapeXml(requiredField(request, 'waterAccountNumber'))}</WaterAccountNumber>`,
    );
    const response = await postXml(
      'AquaCo',
      endpoint('AQUACO_BASE_URL', 'http://aquaco:4200'),
      xml,
    );
    const parsed: unknown = this.parser.parse(await response.text());
    const found = findXmlValue(parsed, 'Found');
    if (found !== 'true') {
      return {
        found: false,
        reason:
          optionalString(findXmlValue(parsed, 'Message')) ??
          'No water bill was found.',
      };
    }
    const amount = findXmlValue(parsed, 'Amount');
    if (typeof amount !== 'string' || !isMoney(amount)) {
      throw new BillerUnavailableError('AquaCo', 'Invalid inquiry amount.');
    }
    return {
      found: true,
      amount,
      billerReference: optionalString(findXmlValue(parsed, 'Reference')),
    };
  }

  async pay(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
    const xml = soapEnvelope(
      'Payment',
      `<WaterAccountNumber>${escapeXml(requiredField(request, 'waterAccountNumber'))}</WaterAccountNumber>` +
        `<Amount>${escapeXml(request.amount)}</Amount>` +
        `<Reference>${escapeXml(request.reference)}</Reference>`,
    );
    const response = await postXml(
      'AquaCo',
      endpoint('AQUACO_BASE_URL', 'http://aquaco:4200'),
      xml,
      request.signal,
    );
    const parsed: unknown = this.parser.parse(await response.text());
    return normalizePaymentResult(
      {
        status: findXmlValue(parsed, 'Status'),
        reference: findXmlValue(parsed, 'Reference'),
        message: findXmlValue(parsed, 'Message'),
      },
      'AquaCo',
    );
  }

  async getPaymentStatus(
    request: BillerPaymentStatusRequest,
  ): Promise<BillerPaymentStatusResult> {
    const xml = soapEnvelope(
      'PaymentStatus',
      `<Reference>${escapeXml(requiredReference(request))}</Reference>`,
    );
    const response = await postXml(
      'AquaCo',
      endpoint('AQUACO_BASE_URL', 'http://aquaco:4200'),
      xml,
      request.signal,
    );
    const responseText = await response.text();
    let parsed: unknown;
    try {
      parsed = this.parser.parse(responseText);
    } catch (error) {
      if (error instanceof Error) {
        return indeterminatePaymentStatus(
          'AquaCo returned a malformed payment status response.',
        );
      }
      throw error;
    }
    return normalizePaymentStatus(
      {
        status: findXmlValue(parsed, 'Status'),
        reference: findXmlValue(parsed, 'Reference'),
        message: findXmlValue(parsed, 'Message'),
      },
      'AquaCo',
    );
  }
}

export class TopUpNetAdapter implements BillerAdapterStrategy {
  get supportsIdempotentSubmission(): boolean {
    return process.env['TOPUPNET_IDEMPOTENCY_CONFIRMED'] === 'true';
  }

  static providerPaymentReference(paymentId: number): string {
    return `TOPUP-PAY-${paymentId}`;
  }

  static paymentIdFromCallbackReference(reference: string): number | null {
    const match = /^TOPUP-PAY-([1-9]\d*)$/.exec(reference);
    if (!match?.[1]) {
      return null;
    }
    const paymentId = Number(match[1]);
    return Number.isSafeInteger(paymentId) ? paymentId : null;
  }

  async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
    const response = await postJson(
      'TopUpNet',
      endpoint('TOPUPNET_BASE_URL', 'http://topupnet:4300'),
      '/v1/inquiries',
      { phone_number: requiredField(request, 'phoneNumber') },
    );
    const result = await readJson(response);
    if (result['status'] === 'not_found') {
      return { found: false, reason: optionalString(result['message']) };
    }
    if (result['status'] !== 'found') {
      throw new BillerUnavailableError('TopUpNet', 'Unexpected inquiry response.');
    }
    return {
      found: true,
      amount: requireMoney(result['amount'], 'TopUpNet'),
      billerReference: optionalString(result['reference']),
    };
  }

  async pay(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
    const response = await postJson(
      'TopUpNet',
      endpoint('TOPUPNET_BASE_URL', 'http://topupnet:4300'),
      '/v1/payments',
      {
        phone_number: requiredField(request, 'phoneNumber'),
        amount: request.amount,
        reference: request.reference,
        callback_url:
          process.env['TOPUPNET_CALLBACK_URL'] ??
          'http://paylink-app:3000/callbacks/topupnet',
      },
      request.signal,
    );
    const result = await readJson(response);
    if (result['status'] === 'accepted') {
      return {
        status: 'Accepted',
        billerReference: optionalString(result['reference']),
      };
    }
    return normalizePaymentResult(result, 'TopUpNet');
  }

  async getPaymentStatus(
    request: BillerPaymentStatusRequest,
  ): Promise<BillerPaymentStatusResult> {
    const response = await postJson(
      'TopUpNet',
      endpoint('TOPUPNET_BASE_URL', 'http://topupnet:4300'),
      '/v1/payment-status',
      { reference: requiredReference(request) },
      request.signal,
    );
    return readPaymentStatusJson(response, 'TopUpNet');
  }
}

async function signedJsonRequest(
  billerName: string,
  baseUrl: string,
  path: string,
  body: string,
  signal?: AbortSignal,
): Promise<Response> {
  const timestamp = Date.now().toString();
  const secret = process.env['ELECTROCO_SIGNING_SECRET'];
  if (!secret) {
    throw new BillerUnavailableError(billerName, 'Signing secret is not configured.');
  }
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return request(billerName, `${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': timestamp,
      'x-signature': signature,
    },
    body,
  }, signal);
}

async function postJson(
  billerName: string,
  baseUrl: string,
  path: string,
  body: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  return request(billerName, `${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, signal);
}

async function postXml(
  billerName: string,
  baseUrl: string,
  body: string,
  signal?: AbortSignal,
): Promise<Response> {
  return request(billerName, `${baseUrl}/soap`, {
    method: 'POST',
    headers: { 'content-type': 'text/xml; charset=utf-8' },
    body,
  }, signal);
}

async function request(
  billerName: string,
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    const timeoutSignal = AbortSignal.timeout(timeoutMs());
    const response = await fetch(url, {
      ...init,
      signal: signal
        ? AbortSignal.any([signal, timeoutSignal])
        : timeoutSignal,
    });
    if (response.status === 409) {
      throw new BillerConflictError(billerName);
    }
    if (!response.ok) {
      throw new BillerUnavailableError(billerName, `HTTP ${response.status}.`);
    }
    return response;
  } catch (error) {
    if (error instanceof BillerConflictError) {
      throw error;
    }
    if (error instanceof BillerUnavailableError) {
      throw error;
    }
    if (
      error instanceof DOMException &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new BillerTimeoutError(billerName);
    }
    throw new BillerUnavailableError(
      billerName,
      error instanceof Error ? error.message : 'Network request failed.',
    );
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json();
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Biller response must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

function normalizePaymentResult(
  result: Record<string, unknown>,
  billerName: string,
): BillerPaymentResult {
  const status = result['status'];
  const billerReference = optionalString(result['reference']);
  if (status === 'paid' || status === 'success') {
    return { status: 'Completed', billerReference };
  }
  if (status === 'accepted') {
    return { status: 'Accepted', billerReference };
  }
  if (status === 'failed' || status === 'refused') {
    return {
      status: 'Failed',
      billerReference,
      reason:
        optionalString(result['message']) ?? `${billerName} refused the payment.`,
    };
  }
  throw new BillerUnavailableError(billerName, 'Unexpected payment response.');
}

function normalizePaymentStatus(
  result: Record<string, unknown>,
  billerName: string,
): BillerPaymentStatusResult {
  const status = result['status'];
  const billerReference = optionalString(result['reference']);
  const reason = optionalString(result['message']);
  if (status === 'paid' || status === 'success') {
    return { status: 'Completed', billerReference, reason };
  }
  if (status === 'failed' || status === 'refused') {
    return { status: 'Failed', billerReference, reason };
  }
  if (status === 'accepted' || status === 'pending') {
    return { status: 'Pending', billerReference, reason };
  }
  if (status === 'not_found') {
    return { status: 'NotFound', reason };
  }
  if (status === 'indeterminate' || status === 'unknown') {
    return { status: 'Indeterminate', billerReference, reason };
  }
  return {
    status: 'Indeterminate',
    reason: reason ?? `${billerName} returned an unrecognized payment status.`,
  };
}

async function readPaymentStatusJson(
  response: Response,
  billerName: string,
): Promise<BillerPaymentStatusResult> {
  const text = await response.text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return indeterminatePaymentStatus(
        `${billerName} returned malformed payment status JSON.`,
      );
    }
    throw error;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return indeterminatePaymentStatus(
      `${billerName} returned an invalid payment status response.`,
    );
  }
  return normalizePaymentStatus(value as Record<string, unknown>, billerName);
}

function indeterminatePaymentStatus(
  reason: string,
): BillerPaymentStatusResult {
  return { status: 'Indeterminate', reason };
}

function soapEnvelope(operation: string, payload: string): string {
  return `<Envelope><Body><${operation}>${payload}</${operation}></Body></Envelope>`;
}

function findXmlValue(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  for (const [childKey, childValue] of Object.entries(value)) {
    if (childKey.toLowerCase() === key.toLowerCase()) {
      return childValue;
    }
    const nestedValue = findXmlValue(childValue, key);
    if (nestedValue !== undefined) {
      return nestedValue;
    }
  }
  return undefined;
}

function requiredField(
  request: BillerInquiryRequest,
  fieldName: string,
): string {
  const value = request.fields[fieldName];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${fieldName} is required.`);
  }
  return value.trim();
}

function requiredReference(
  request: BillerPaymentStatusRequest,
): string {
  if (
    typeof request.reference !== 'string' ||
    request.reference.trim() === ''
  ) {
    throw new Error('reference is required.');
  }
  return request.reference.trim();
}

function egpToPiasters(amount: string): number {
  if (!isMoney(amount)) {
    throw new Error('Payment amount must have up to two decimal places.');
  }
  const [whole, fraction = ''] = amount.split('.');
  const piasters = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (piasters > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Payment amount is too large.');
  }
  return Number(piasters);
}

function piastersToEgp(value: unknown): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new BillerUnavailableError('ElectroCo', 'Invalid piaster amount.');
  }
  const piasters = BigInt(value);
  return `${piasters / 100n}.${String(piasters % 100n).padStart(2, '0')}`;
}

function requireMoney(value: unknown, billerName: string): string {
  if (typeof value !== 'string' || !isMoney(value)) {
    throw new BillerUnavailableError(billerName, 'Invalid amount in response.');
  }
  const [whole, fraction = ''] = value.split('.');
  return `${BigInt(whole)}.${fraction.padEnd(2, '0')}`;
}

function isMoney(value: string): boolean {
  return /^\d+(?:\.\d{1,2})?$/.test(value);
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function endpoint(environmentName: string, fallback: string): string {
  return (process.env[environmentName] ?? fallback).replace(/\/$/, '');
}

function timeoutMs(): number {
  const configured = Number(process.env['BILLER_TIMEOUT_MS'] ?? '10000');
  return Number.isInteger(configured) && configured > 0 ? configured : 10000;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
