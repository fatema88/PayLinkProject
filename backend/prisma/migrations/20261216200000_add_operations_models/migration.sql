CREATE TABLE "payment_limit" (
    "limit_id" SERIAL NOT NULL,
    "verification_level" "VerificationLevel" NOT NULL,
    "daily_limit" DECIMAL(12,2) NOT NULL,
    "min_payment" DECIMAL(12,2) NOT NULL,
    "max_payment" DECIMAL(12,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "payment_limit_pkey" PRIMARY KEY ("limit_id")
);

CREATE UNIQUE INDEX "payment_limit_verification_level_key"
ON "payment_limit"("verification_level");

INSERT INTO "payment_limit" ("verification_level", "daily_limit", "min_payment", "max_payment")
VALUES
    ('Basic', 5000.00, 5.00, 10000.00),
    ('Verified', 30000.00, 5.00, 10000.00);

CREATE TABLE "settlement_file" (
    "settlement_id" SERIAL NOT NULL,
    "provider_name" VARCHAR(255) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "content" JSONB NOT NULL,
    "status" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "settlement_file_pkey" PRIMARY KEY ("settlement_id")
);

CREATE INDEX "settlement_file_provider_name_created_at_idx"
ON "settlement_file"("provider_name", "created_at");

CREATE TABLE "reconciliation_report" (
    "report_id" SERIAL NOT NULL,
    "settlement_id" INTEGER NOT NULL,
    "status" VARCHAR(255) NOT NULL,
    "matched_count" INTEGER NOT NULL,
    "mismatched_count" INTEGER NOT NULL,
    "differences" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reconciliation_report_pkey" PRIMARY KEY ("report_id")
);

CREATE INDEX "reconciliation_report_status_created_at_idx"
ON "reconciliation_report"("status", "created_at");

ALTER TABLE "reconciliation_report"
ADD CONSTRAINT "reconciliation_report_settlement_id_fkey"
FOREIGN KEY ("settlement_id") REFERENCES "settlement_file"("settlement_id")
ON DELETE RESTRICT ON UPDATE CASCADE;
