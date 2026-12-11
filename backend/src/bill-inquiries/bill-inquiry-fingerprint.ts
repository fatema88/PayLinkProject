import { createHmac, timingSafeEqual } from 'node:crypto';

export const BILL_INQUIRY_FINGERPRINT_KEY_VERSION = 1;

export function validateBillInquiryFingerprintSecret(
  secret: string | undefined,
): string {
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error(
      'BILL_INQUIRY_FINGERPRINT_SECRET must be configured with at least 32 bytes.',
    );
  }
  return secret;
}

export function getBillInquiryFingerprintSecret(): string {
  return validateBillInquiryFingerprintSecret(
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'],
  );
}

export function createBillInquiryFingerprint(
  serviceId: number,
  fields: Record<string, string>,
  secret: string = getBillInquiryFingerprintSecret(),
): string {
  const canonicalFields = Object.keys(fields)
    .sort()
    .map((fieldName) => [fieldName, fields[fieldName]]);
  const canonicalInput = JSON.stringify({ serviceId, fields: canonicalFields });

  return createHmac('sha256', secret)
    .update(canonicalInput, 'utf8')
    .digest('hex');
}

export function matchesBillInquiryFingerprint(
  serviceId: number,
  fields: Record<string, string>,
  fingerprint: string,
  keyVersion: number,
  secret: string = getBillInquiryFingerprintSecret(),
): boolean {
  if (
    keyVersion !== BILL_INQUIRY_FINGERPRINT_KEY_VERSION ||
    !/^[0-9a-f]{64}$/.test(fingerprint)
  ) {
    return false;
  }

  const expected = Buffer.from(
    createBillInquiryFingerprint(serviceId, fields, secret),
    'hex',
  );
  const actual = Buffer.from(fingerprint, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
