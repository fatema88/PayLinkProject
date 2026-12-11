import {
  BILL_INQUIRY_FINGERPRINT_KEY_VERSION,
  createBillInquiryFingerprint,
  matchesBillInquiryFingerprint,
  validateBillInquiryFingerprintSecret,
} from './bill-inquiry-fingerprint';

describe('Bill Inquiry fingerprint', () => {
  const secret = 'a-test-secret-with-at-least-32-bytes';

  it('is deterministic regardless of field insertion order', () => {
    const first = createBillInquiryFingerprint(
      7,
      { meterNumber: '00123', region: 'north' },
      secret,
    );
    const second = createBillInquiryFingerprint(
      7,
      { region: 'north', meterNumber: '00123' },
      secret,
    );

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it('preserves submitted field values and detects a mismatch', () => {
    const fingerprint = createBillInquiryFingerprint(
      7,
      { meterNumber: ' 00123 ' },
      secret,
    );

    expect(
      matchesBillInquiryFingerprint(
        7,
        { meterNumber: ' 00123 ' },
        fingerprint,
        BILL_INQUIRY_FINGERPRINT_KEY_VERSION,
        secret,
      ),
    ).toBe(true);
    expect(
      matchesBillInquiryFingerprint(
        7,
        { meterNumber: '00123' },
        fingerprint,
        BILL_INQUIRY_FINGERPRINT_KEY_VERSION,
        secret,
      ),
    ).toBe(false);
    expect(
      matchesBillInquiryFingerprint(
        7,
        { meterNumber: ' 00123 ' },
        fingerprint,
        BILL_INQUIRY_FINGERPRINT_KEY_VERSION + 1,
        secret,
      ),
    ).toBe(false);
  });

  it('requires a configured secret of at least 32 UTF-8 bytes', () => {
    expect(() => validateBillInquiryFingerprintSecret(undefined)).toThrow(
      'BILL_INQUIRY_FINGERPRINT_SECRET',
    );
    expect(() => validateBillInquiryFingerprintSecret('short')).toThrow(
      'at least 32 bytes',
    );
    expect(
      validateBillInquiryFingerprintSecret('01234567890123456789012345678901'),
    ).toBe('01234567890123456789012345678901');
  });
});
