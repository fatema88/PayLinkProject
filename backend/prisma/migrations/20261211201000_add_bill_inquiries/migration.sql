CREATE TABLE "bill_inquiry" (
    "bill_inquiry_id" SERIAL NOT NULL,
    "customer_account_id" INTEGER NOT NULL,
    "requesting_account_id" INTEGER NOT NULL,
    "service_id" INTEGER NOT NULL,
    "provider_name" TEXT NOT NULL,
    "bill_amount" DECIMAL(12,2) NOT NULL,
    "service_fee" DECIMAL(12,2) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "biller_reference" TEXT,
    "input_fingerprint" CHAR(64) NOT NULL,
    "fingerprint_key_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bill_inquiry_pkey" PRIMARY KEY ("bill_inquiry_id")
);

CREATE INDEX "bill_inquiry_customer_account_id_expires_at_idx"
    ON "bill_inquiry"("customer_account_id", "expires_at");

CREATE INDEX "bill_inquiry_requesting_account_id_expires_at_idx"
    ON "bill_inquiry"("requesting_account_id", "expires_at");

CREATE INDEX "bill_inquiry_service_id_idx"
    ON "bill_inquiry"("service_id");

ALTER TABLE "bill_inquiry"
    ADD CONSTRAINT "bill_inquiry_customer_account_id_fkey"
    FOREIGN KEY ("customer_account_id") REFERENCES "account"("account_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "bill_inquiry"
    ADD CONSTRAINT "bill_inquiry_requesting_account_id_fkey"
    FOREIGN KEY ("requesting_account_id") REFERENCES "account"("account_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "bill_inquiry"
    ADD CONSTRAINT "bill_inquiry_service_id_fkey"
    FOREIGN KEY ("service_id") REFERENCES "service"("service_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
