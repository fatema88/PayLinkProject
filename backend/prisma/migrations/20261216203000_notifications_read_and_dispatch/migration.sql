ALTER TYPE "NotificationDeliveryStatus" ADD VALUE 'Processing';

ALTER TABLE "notification"
ADD COLUMN "is_read" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "next_attempt_at" TIMESTAMPTZ(6),
ADD COLUMN "lease_expires_at" TIMESTAMPTZ(6),
ADD COLUMN "lease_token" TEXT;

CREATE INDEX "notification_account_id_created_at_idx"
ON "notification"("account_id", "created_at");

CREATE INDEX "notification_delivery_status_next_attempt_at_idx"
ON "notification"("delivery_status", "next_attempt_at");
