import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const biller = process.env.BILLER_KIND;
const port = Number(process.env.PORT ?? defaultPort(biller));
const topUpNetCallbackSecret = process.env.TOPUPNET_CALLBACK_SECRET;
if (
  biller === 'TopUpNet' &&
  (!topUpNetCallbackSecret ||
    Buffer.byteLength(topUpNetCallbackSecret, 'utf8') < 32)
) {
  throw new Error(
    'TOPUPNET_CALLBACK_SECRET must be configured with at least 32 bytes.',
  );
}
const waterBills = new Map();
const paymentStore = new Map();
const stateDirectory = resolve(
  process.env.MOCK_STATE_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '.mock-state', biller ?? 'unknown'),
);
const paymentStorePath = join(stateDirectory, 'payments.json');

await loadPaymentStore();

class MockRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MockRequestError';
  }
}

const server = createServer(async (request, response) => {
  if (request.url === '/health') {
    return sendJson(response, 200, { status: 'ok', biller });
  }

  try {
    await delay(configuredNumber('MOCK_DELAY_MS', 0));
    const body = await readBody(request);
    switch (biller) {
      case 'ElectroCo':
        return await handleElectroCo(request, response, body);
      case 'AquaCo':
        return await handleAquaCo(response, body);
      case 'TopUpNet':
        return await handleTopUpNet(request, response, body);
      default:
        return sendJson(response, 500, { message: 'Unknown mock biller.' });
    }
  } catch (error) {
    if (error instanceof MockRequestError) {
      return sendJson(response, 400, { message: error.message });
    }
    console.error('Mock provider request failed.', error);
    return sendJson(response, 500, {
      message: 'Mock provider request failed.',
    });
  }
});

server.listen(port, '0.0.0.0');

function handleElectroCo(request, response, rawBody) {
  if (!verifyElectroSignature(request, rawBody)) {
    return sendJson(response, 401, {
      status: 'failed',
      message: 'Invalid signature.',
    });
  }
  const body = parseJson(rawBody);
  if (request.url === '/v2/inquiries') {
    if (body.meter_id === 'missing') {
      return sendJson(response, 200, { status: 'not_found' });
    }
    return sendJson(response, 200, {
      status: 'found',
      amount_piasters: 35000,
      reference: `ELEC-${body.meter_id}`,
    });
  }
  if (request.url === '/v2/payments') {
    const result =
      process.env.MOCK_FAIL_PAYMENTS === 'true'
        ? {
            status: 'failed',
            reference: `ELEC-${body.reference}`,
            message: 'ElectroCo is configured to refuse payments.',
          }
        : {
            status: 'paid',
            reference: `ELEC-${body.reference}`,
          };
    return handlePaymentSubmission(response, body.reference, body, {
      statusCode: 200,
      contentType: 'application/json',
      body: result,
      paymentStatus: result.status,
    });
  }
  if (request.url === '/v2/payment-status') {
    const body = parseJson(rawBody);
    const payment = paymentStore.get(body.reference);
    return sendJson(
      response,
      200,
      payment
        ? {
            status: payment.paymentStatus,
            reference: `ELEC-${body.reference}`,
            ...(payment.reason === undefined ? {} : { message: payment.reason }),
          }
        : { status: 'not_found' },
    );
  }
  return sendJson(response, 404, { message: 'Unknown ElectroCo endpoint.' });
}

function handleAquaCo(response, xml) {
  if (xml.includes('<PaymentStatus>')) {
    const reference = xmlValue(xml, 'Reference');
    const payment = paymentStore.get(reference);
    const status = payment ? toAquaStatus(payment.paymentStatus) : 'not_found';
    const providerReference = payment ? `AQUA-${escapeXml(reference)}` : '';
    return sendXml(
      response,
      `<Envelope><Body><PaymentStatusResponse><Status>${status}</Status>${providerReference ? `<Reference>${providerReference}</Reference>` : ''}</PaymentStatusResponse></Body></Envelope>`,
    );
  }

  const accountNumber = xmlValue(xml, 'WaterAccountNumber');
  if (accountNumber === 'missing') {
    return sendXml(
      response,
      '<Envelope><Body><InquiryResponse><Found>false</Found><Message>Water account not found.</Message></InquiryResponse></Body></Envelope>',
    );
  }
  if (xml.includes('<Inquiry>')) {
    waterBills.set(accountNumber, '350.00');
    return sendXml(
      response,
      `<Envelope><Body><InquiryResponse><Found>true</Found><Amount>350.00</Amount><Reference>AQUA-${escapeXml(accountNumber)}</Reference></InquiryResponse></Body></Envelope>`,
    );
  }
  if (xml.includes('<Payment>')) {
    const amount = xmlValue(xml, 'Amount');
    const reference = xmlValue(xml, 'Reference');
    const billAmount = waterBills.get(accountNumber) ?? '350.00';
    let result;
    if (toMinorUnits(amount) > toMinorUnits(billAmount)) {
      result =
        '<Envelope><Body><PaymentResponse><Status>refused</Status><Message>Payment exceeds the bill amount.</Message><ErrorCode>OVERPAY</ErrorCode></PaymentResponse></Body></Envelope>';
    } else if (process.env.MOCK_FAIL_PAYMENTS === 'true') {
      result =
        '<Envelope><Body><PaymentResponse><Status>refused</Status><Message>AquaCo payment was refused.</Message><ErrorCode>DECLINED</ErrorCode></PaymentResponse></Body></Envelope>';
    } else {
      result = `<Envelope><Body><PaymentResponse><Status>paid</Status><Reference>AQUA-${escapeXml(reference)}</Reference></PaymentResponse></Body></Envelope>`;
    }
    const resultStatus = xmlValue(result, 'Status');
    return handlePaymentSubmission(
      response,
      reference,
      {
        accountNumber,
        amount,
        reference,
      },
      {
        statusCode: 200,
        contentType: 'text/xml; charset=utf-8',
        body: result,
        paymentStatus: resultStatus,
      },
    );
  }
  return sendXml(response, '<Envelope><Body><Fault>Unknown request.</Fault></Body></Envelope>', 404);
}

function handleTopUpNet(request, response, rawBody) {
  const body = parseJson(rawBody);
  if (request.url === '/v1/payment-status') {
    const payment = paymentStore.get(body.reference);
    return sendJson(
      response,
      200,
      payment
        ? {
            status: getStoredPaymentStatus(payment),
            reference: `TOPUP-${body.reference}`,
          }
        : { status: 'not_found' },
    );
  }
  if (request.url !== '/v1/inquiries' && request.url !== '/v1/payments') {
    return sendJson(response, 404, { message: 'Unknown TopUpNet endpoint.' });
  }
  if (body.phone_number === 'missing') {
    return sendJson(response, 200, {
      status: 'not_found',
      message: 'Mobile number not found.',
    });
  }
  if (body.reference === undefined) {
    return sendJson(response, 200, {
      status: 'found',
      amount: '100.00',
      reference: `TOPUP-${body.phone_number}`,
    });
  }
  const reference = `TOPUP-${body.reference}`;
  const result = {
    status: 'accepted',
    reference,
  };
  const finalStatus = process.env.TOPUPNET_FINAL_STATUS ?? 'success';
  return handlePaymentSubmission(
    response,
    body.reference,
    body,
    {
      statusCode: 202,
      contentType: 'application/json',
      body: result,
      paymentStatus: 'accepted',
      finalStatus,
      finalizesAt: Date.now() + configuredNumber('TOPUPNET_CALLBACK_DELAY_MS', 1000),
    },
    () => {
      void sendTopUpCallback(body.callback_url, reference);
    },
  );
}

async function sendTopUpCallback(callbackUrl, reference) {
  const callback = {
    eventId: `TOPUP-EVENT-${reference}`,
    reference,
    status: process.env.TOPUPNET_FINAL_STATUS ?? 'success',
  };
  const send = async () => {
    await delay(configuredNumber('TOPUPNET_CALLBACK_DELAY_MS', 1000));
    try {
      const body = Buffer.from(JSON.stringify(callback), 'utf8');
      const timestamp = Date.now().toString();
      const signature = createHmac('sha256', topUpNetCallbackSecret)
        .update(timestamp)
        .update('.')
        .update(body)
        .digest('hex');
      await fetch(callbackUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-timestamp': timestamp,
          'x-signature': signature,
        },
        body,
      });
    } catch {
      return;
    }
  };
  void send();
  if (process.env.TOPUPNET_DUPLICATE_CALLBACK === 'true') {
    void send();
  }
}

async function handlePaymentSubmission(response, reference, payload, entry, onCreated) {
  if (typeof reference !== 'string' || reference.trim() === '') {
    return sendJson(response, 400, {
      message: 'Payment reference is required.',
    });
  }
  const fingerprint = createHash('sha256').update(canonicalJson(payload)).digest('hex');
  const result = await withPaymentStoreLock(async () => {
    const existing = paymentStore.get(reference);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        return { conflict: true };
      }
      return { entry: existing, created: false };
    }

    const stored = { ...entry, fingerprint };
    paymentStore.set(reference, stored);
    try {
      await persistPaymentStore();
    } catch (error) {
      paymentStore.delete(reference);
      throw error;
    }
    return { entry: stored, created: true };
  });

  if (result.conflict) {
    return sendJson(response, 409, {
      status: 'conflict',
      message: 'Payment reference was already used with a different payload.',
    });
  }

  sendStoredResponse(response, result.entry);
  if (result.created) {
    onCreated?.();
  }
}

function getStoredPaymentStatus(payment) {
  if (payment.finalizesAt !== undefined && Date.now() >= payment.finalizesAt) {
    return payment.finalStatus;
  }
  return payment.paymentStatus;
}

function toAquaStatus(status) {
  if (status === 'paid' || status === 'success') {
    return 'paid';
  }
  if (status === 'failed' || status === 'refused') {
    return 'refused';
  }
  if (status === 'accepted' || status === 'pending') {
    return 'accepted';
  }
  if (status === 'not_found') {
    return 'not_found';
  }
  return 'indeterminate';
}

function sendStoredResponse(response, entry) {
  response.writeHead(entry.statusCode, { 'content-type': entry.contentType });
  response.end(entry.contentType.startsWith('application/json') ? JSON.stringify(entry.body) : entry.body);
}

async function loadPaymentStore() {
  await mkdir(stateDirectory, { recursive: true });
  let contents;
  try {
    contents = await readFile(paymentStorePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return;
    }
    throw error;
  }
  const entries = JSON.parse(contents);
  if (!Array.isArray(entries)) {
    throw new Error('Mock payment store must contain an array.');
  }
  for (const [reference, payment] of entries) {
    if (
      typeof reference !== 'string' ||
      payment === null ||
      typeof payment !== 'object'
    ) {
      throw new Error('Mock payment store contains an invalid entry.');
    }
    paymentStore.set(reference, payment);
  }
}

// The JSON store and this queue are single-process only; do not share a provider
// state directory across processes or replicas.
let storeLock = Promise.resolve();

function withPaymentStoreLock(operation) {
  const result = storeLock.then(operation, operation);
  storeLock = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function persistPaymentStore() {
  const temporaryPath = join(stateDirectory, `payments-${process.pid}-${randomUUID()}.tmp`);
  await writeFile(temporaryPath, JSON.stringify([...paymentStore]), {
    flag: 'wx',
  });
  await rename(temporaryPath, paymentStorePath);
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function verifyElectroSignature(request, rawBody) {
  const timestamp = request.headers['x-timestamp'];
  const received = request.headers['x-signature'];
  const secret = process.env.ELECTROCO_SIGNING_SECRET;
  if (typeof timestamp !== 'string' || typeof received !== 'string' || !secret) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes);
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
  }
  return body;
}

function parseJson(value) {
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new MockRequestError('Invalid JSON request body.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new MockRequestError('Request body must be a JSON object.');
  }
  return parsed;
}

function xmlValue(xml, name) {
  const value = xml.match(new RegExp(`<${name}>(.*?)</${name}>`))?.[1] ?? '';
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

function sendXml(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'text/xml; charset=utf-8' });
  response.end(value);
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function toMinorUnits(value) {
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function configuredNumber(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function defaultPort(name) {
  return name === 'ElectroCo' ? 4100 : name === 'AquaCo' ? 4200 : 4300;
}
