if (process.env.TOPUPNET_CALLBACK_SECRET === undefined) {
  process.env.TOPUPNET_CALLBACK_SECRET =
    'test-topupnet-callback-secret-with-at-least-32-bytes';
}

if (process.env.PAYMENT_DISPATCH_ENCRYPTION_KEY === undefined) {
  process.env.PAYMENT_DISPATCH_ENCRYPTION_KEY = 'f'.repeat(64);
}
