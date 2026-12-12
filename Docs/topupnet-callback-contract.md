# TopUpNet Callback Contract (PayLink Integration)

This is the project-level contract used by PayLink and its TopUpNet mock. It is
not an official TopUpNet provider specification.

## Payload

The callback is sent to `POST /callbacks/topupnet` as JSON:

```json
{
  "eventId": "TOPUP-EVENT-TOPUP-PAY-123",
  "reference": "TOPUP-PAY-123",
  "status": "success"
}
```

`eventId` is the provider event identifier, `reference` is the reference
returned for the stable PayLink payment reference `PAY-{payment.id}`, and
`status` is exactly `success`, `failed`, or `pending`. The current callback
payload has no amount field; PayLink therefore uses the persisted payment
amount for wallet operations and cannot compare a provider-reported amount.

## Signature

The sender provides `x-timestamp` (Unix time in milliseconds) and
`x-signature` (64 hexadecimal characters). The signature is:

```text
hex(HMAC-SHA256(TOPUPNET_CALLBACK_SECRET, UTF8(x-timestamp + "." + rawRequestBody)))
```

The exact received request-body bytes are signed. Timestamps outside PayLink's
five-minute acceptance window are rejected. Comparison is constant-time.
`TOPUPNET_CALLBACK_SECRET` is a dedicated shared secret, separate from
ElectroCo credentials, and must be at least 32 bytes. Configure the same value
for the PayLink application and the TopUpNet mock through the deployment
secret manager/environment; do not commit it.

## Payment recovery and provider idempotency

The dispatch worker uses `PAY-{payment.id}` for every submission and queries
status after 1, 5, and 15 minutes. A `NotFound` status is not treated as a
failed payment. Re-submission after an ambiguous attempt is permitted only
when the corresponding `*_IDEMPOTENCY_CONFIRMED` deployment flag is enabled.
The Docker Compose defaults enable these flags only for this repository's
idempotent mock providers. Do not enable them for a real provider until its
documentation confirms the same-reference/same-payload behavior.

Billing fields stored for durable recovery are encrypted with
AES-256-GCM using the dedicated `PAYMENT_DISPATCH_ENCRYPTION_KEY` (64 hex
characters). The key must be provided by the deployment secret manager and
retained for as long as pending dispatch records need recovery.
