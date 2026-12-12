DROP INDEX "payment_idempotency_key_key";

ALTER TABLE "payment"
    ADD COLUMN "bill_inquiry_id" INTEGER;

CREATE TABLE "payment_idempotency" (
    "payment_idempotency_id" SERIAL NOT NULL,
    "customer_account_id" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_fingerprint" CHAR(64) NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_idempotency_pkey" PRIMARY KEY ("payment_idempotency_id")
);

CREATE UNIQUE INDEX "payment_idempotency_customer_account_id_idempotency_key_key"
    ON "payment_idempotency"("customer_account_id", "idempotency_key");

CREATE UNIQUE INDEX "payment_idempotency_payment_id_key"
    ON "payment_idempotency"("payment_id");

CREATE INDEX "payment_idempotency_expires_at_idx"
    ON "payment_idempotency"("expires_at");

ALTER TABLE "payment"
    ADD CONSTRAINT "payment_bill_inquiry_id_fkey"
    FOREIGN KEY ("bill_inquiry_id") REFERENCES "bill_inquiry"("bill_inquiry_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_idempotency"
    ADD CONSTRAINT "payment_idempotency_customer_account_id_fkey"
    FOREIGN KEY ("customer_account_id") REFERENCES "account"("account_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_idempotency"
    ADD CONSTRAINT "payment_idempotency_payment_id_fkey"
    FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
