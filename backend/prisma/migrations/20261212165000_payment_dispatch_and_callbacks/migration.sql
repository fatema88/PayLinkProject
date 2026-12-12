CREATE TYPE "PaymentDispatchState" AS ENUM (
    'Pending',
    'Dispatching',
    'CheckingStatus',
    'AwaitingStatus',
    'Completed',
    'Failed',
    'Exhausted'
);

ALTER TABLE "biller_callback"
    ALTER COLUMN "payment_id" DROP NOT NULL,
    ALTER COLUMN "callback_status" TYPE TEXT
        USING LOWER("callback_status"::TEXT),
    ADD COLUMN "provider_reference" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "processing_outcome" TEXT NOT NULL DEFAULT 'Applied',
    ADD COLUMN "payload_hash" CHAR(64);

DROP TYPE "CallbackStatus";

CREATE TABLE "payment_dispatch" (
    "payment_dispatch_id" SERIAL NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "provider_name" TEXT NOT NULL,
    "encrypted_request" TEXT NOT NULL,
    "state" "PaymentDispatchState" NOT NULL DEFAULT 'Pending',
    "submission_attempts" INTEGER NOT NULL DEFAULT 0,
    "status_check_attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_expires_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(160),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_dispatch_pkey" PRIMARY KEY ("payment_dispatch_id")
);

CREATE UNIQUE INDEX "payment_dispatch_payment_id_key"
    ON "payment_dispatch"("payment_id");

CREATE INDEX "payment_dispatch_state_next_attempt_at_idx"
    ON "payment_dispatch"("state", "next_attempt_at");

ALTER TABLE "payment_dispatch"
    ADD CONSTRAINT "payment_dispatch_payment_id_fkey"
    FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "payment_dispatch" (
    "payment_id",
    "provider_name",
    "encrypted_request",
    "state",
    "next_attempt_at"
)
SELECT
    p."payment_id",
    b."name",
    '',
    'AwaitingStatus',
    CURRENT_TIMESTAMP + INTERVAL '1 minute'
FROM "payment" p
JOIN "service" s ON s."service_id" = p."service_id"
JOIN "biller" b ON b."biller_id" = s."biller_id"
WHERE p."status"::TEXT IN ('FundsHeld', 'SentToBiller', 'Unknown')
ON CONFLICT ("payment_id") DO NOTHING;
