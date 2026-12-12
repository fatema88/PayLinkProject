import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const CALLBACK_SIGNATURE_WINDOW_MS = 5 * 60 * 1000;

export function validateTopUpNetCallbackSecret(secret: string | undefined): void {
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error(
      'TOPUPNET_CALLBACK_SECRET must be configured with at least 32 bytes.',
    );
  }
}

export function validatePaymentDispatchEncryptionKey(
  key: string | undefined,
): asserts key is string {
  if (!key || !/^[a-fA-F0-9]{64}$/.test(key)) {
    throw new Error(
      'PAYMENT_DISPATCH_ENCRYPTION_KEY must be configured as 64 hexadecimal characters.',
    );
  }
}

export function signTopUpNetCallback(
  rawBody: Buffer,
  timestamp: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(timestamp)
    .update('.')
    .update(rawBody)
    .digest('hex');
}

export function verifyTopUpNetCallbackSignature(
  rawBody: Buffer | undefined,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string | undefined,
  now = Date.now(),
): boolean {
  if (!rawBody || !timestamp || !signature || !secret) {
    return false;
  }
  if (!/^\d{13}$/.test(timestamp) || !/^[a-fA-F0-9]{64}$/.test(signature)) {
    return false;
  }

  const timestampMs = Number(timestamp);
  if (
    !Number.isSafeInteger(timestampMs) ||
    Math.abs(now - timestampMs) > CALLBACK_SIGNATURE_WINDOW_MS
  ) {
    return false;
  }

  const expected = Buffer.from(signTopUpNetCallback(rawBody, timestamp, secret));
  const received = Buffer.from(signature.toLowerCase());
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}

export function encryptPaymentDispatchRequest(
  value: Record<string, string>,
  paymentId: number,
  providerName: string,
): string {
  const key = getPaymentDispatchEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${providerName}:${paymentId}`, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptPaymentDispatchRequest(
  encrypted: string,
  paymentId: number,
  providerName: string,
): Record<string, string> {
  const [version, ivText, tagText, ciphertextText, extra] = encrypted.split('.');
  if (
    version !== 'v1' ||
    !ivText ||
    !tagText ||
    ciphertextText === undefined ||
    extra !== undefined
  ) {
    throw new Error('Stored payment dispatch request has an invalid format.');
  }

  const decipher = createDecipheriv(
    'aes-256-gcm',
    getPaymentDispatchEncryptionKey(),
    Buffer.from(ivText, 'base64url'),
  );
  decipher.setAAD(Buffer.from(`${providerName}:${paymentId}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
  const parsed: unknown = JSON.parse(plaintext);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.values(parsed).some((item) => typeof item !== 'string')
  ) {
    throw new Error('Stored payment dispatch request has an invalid shape.');
  }
  return parsed as Record<string, string>;
}

export function hashCallbackPayload(rawBody: Buffer): string {
  return createHash('sha256').update(rawBody).digest('hex');
}

function getPaymentDispatchEncryptionKey(): Buffer {
  const key = process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];
  validatePaymentDispatchEncryptionKey(key);
  return Buffer.from(key, 'hex');
}
