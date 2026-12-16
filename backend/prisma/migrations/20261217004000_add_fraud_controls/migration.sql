ALTER TABLE "account"
ADD COLUMN "temporarily_blocked_until" TIMESTAMPTZ(6);

ALTER TABLE "payment"
ADD COLUMN "rejection_reason" VARCHAR(500);
