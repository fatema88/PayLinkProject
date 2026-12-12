ALTER TYPE "RefundRequestStatus" ADD VALUE 'Pending';

ALTER TABLE "refund_request"
ALTER COLUMN "support_account_id" DROP NOT NULL;

CREATE UNIQUE INDEX "refund_request_payment_id_key"
ON "refund_request"("payment_id");
