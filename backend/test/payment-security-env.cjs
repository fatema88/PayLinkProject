if (process.env.TOPUPNET_CALLBACK_SECRET === undefined) {
  process.env.TOPUPNET_CALLBACK_SECRET =
    'test-topupnet-callback-secret-with-at-least-32-bytes';
}

if (process.env.PAYMENT_DISPATCH_ENCRYPTION_KEY === undefined) {
  process.env.PAYMENT_DISPATCH_ENCRYPTION_KEY = 'f'.repeat(64);
}

if (process.env.BILL_INQUIRY_FINGERPRINT_SECRET === undefined) {
  process.env.BILL_INQUIRY_FINGERPRINT_SECRET =
    'test-bill-inquiry-fingerprint-secret-32-bytes';
}

if (process.env.JWT_SECRET === undefined) {
  process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-bytes';
}
