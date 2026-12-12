ALTER TABLE "payment_dispatch"
    ADD COLUMN "lease_token" UUID;

ALTER TABLE "biller_callback"
    DROP CONSTRAINT "biller_callback_payment_id_fkey",
    ADD CONSTRAINT "biller_callback_payment_id_fkey"
        FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id")
        ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "refund_request"
    DROP CONSTRAINT "refund_request_support_account_id_fkey",
    ADD CONSTRAINT "refund_request_support_account_id_fkey"
        FOREIGN KEY ("support_account_id") REFERENCES "account"("account_id")
        ON DELETE SET NULL ON UPDATE CASCADE;
