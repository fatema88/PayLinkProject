import {
  decryptPaymentDispatchRequest,
  encryptPaymentDispatchRequest,
  signTopUpNetCallback,
  validatePaymentDispatchEncryptionKey,
  verifyTopUpNetCallbackSignature,
} from './payment-security';

describe('payment security helpers', () => {
  const originalKey = process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];
    } else {
      process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'] = originalKey;
    }
  });

  it('encrypts recovery fields and authenticates the payment/provider context', () => {
    process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'] = 'a'.repeat(64);
    const fields = { accountNumber: 'private-value' };
    const encrypted = encryptPaymentDispatchRequest(fields, 23, 'TopUpNet');

    expect(encrypted).not.toContain('private-value');
    expect(decryptPaymentDispatchRequest(encrypted, 23, 'TopUpNet')).toEqual(
      fields,
    );
    expect(() =>
      decryptPaymentDispatchRequest(encrypted, 24, 'TopUpNet'),
    ).toThrow();
  });

  it('requires an exact 256-bit hex key', () => {
    expect(() => validatePaymentDispatchEncryptionKey('short')).toThrow(
      'PAYMENT_DISPATCH_ENCRYPTION_KEY',
    );
  });

  it('verifies signed callback raw bytes and rejects tampering or stale timestamps', () => {
    const secret = 'test-topupnet-callback-secret-with-at-least-32-bytes';
    const rawBody = Buffer.from(
      '{"eventId":"e-1","reference":"TOPUP-PAY-23","status":"success"}',
    );
    const timestamp = '1797100000000';
    const signature = signTopUpNetCallback(rawBody, timestamp, secret);
    const now = Number(timestamp);

    expect(
      verifyTopUpNetCallbackSignature(
        rawBody,
        timestamp,
        signature,
        secret,
        now,
      ),
    ).toBe(true);
    expect(
      verifyTopUpNetCallbackSignature(
        Buffer.from(`${rawBody.toString()} `),
        timestamp,
        signature,
        secret,
        now,
      ),
    ).toBe(false);
    expect(
      verifyTopUpNetCallbackSignature(
        rawBody,
        String(now - 5 * 60 * 1000 - 1),
        signature,
        secret,
        now,
      ),
    ).toBe(false);
  });
});
