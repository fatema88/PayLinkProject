-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('Customer', 'Agent', 'Admin', 'Support');

-- CreateEnum
CREATE TYPE "VerificationLevel" AS ENUM ('Basic', 'Verified');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('Active', 'Blocked');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('Initiated', 'FundsHeld', 'SentToBiller', 'Completed', 'Failed', 'Unknown', 'Rejected', 'Refunded');

-- CreateEnum
CREATE TYPE "BillerStatus" AS ENUM ('Active', 'Inactive');

-- CreateEnum
CREATE TYPE "ServiceStatus" AS ENUM ('Active', 'Inactive');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('SimulatedCard', 'AgentCash');

-- CreateEnum
CREATE TYPE "FeeType" AS ENUM ('Fixed', 'Percentage', 'Tiered');

-- CreateEnum
CREATE TYPE "RefundRequestStatus" AS ENUM ('PendingReview', 'Approved', 'Rejected');

-- CreateEnum
CREATE TYPE "CallbackStatus" AS ENUM ('Success', 'Failed');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('SMS', 'Push');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('Pending', 'Sent', 'Undelivered');

-- CreateTable
CREATE TABLE "account" (
    "account_id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "account_type" "AccountType" NOT NULL,
    "verification_level" "VerificationLevel" NOT NULL,
    "status" "AccountStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "wallet" (
    "wallet_id" SERIAL NOT NULL,
    "account_id" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,

    CONSTRAINT "wallet_pkey" PRIMARY KEY ("wallet_id")
);

-- CreateTable
CREATE TABLE "ledger_entry" (
    "entry_id" SERIAL NOT NULL,
    "wallet_id" INTEGER NOT NULL,
    "payment_id" INTEGER,
    "top_up_id" INTEGER,
    "entry_type" TEXT NOT NULL,
    "balance_type" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entry_pkey" PRIMARY KEY ("entry_id")
);

-- CreateTable
CREATE TABLE "top_up" (
    "top_up_id" SERIAL NOT NULL,
    "wallet_id" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "status" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "top_up_pkey" PRIMARY KEY ("top_up_id")
);

-- CreateTable
CREATE TABLE "biller" (
    "biller_id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "status" "BillerStatus" NOT NULL,

    CONSTRAINT "biller_pkey" PRIMARY KEY ("biller_id")
);

-- CreateTable
CREATE TABLE "service" (
    "service_id" SERIAL NOT NULL,
    "biller_id" INTEGER NOT NULL,
    "service_name" TEXT NOT NULL,
    "min_amount" DECIMAL(12,2) NOT NULL,
    "max_amount" DECIMAL(12,2) NOT NULL,
    "status" "ServiceStatus" NOT NULL,

    CONSTRAINT "service_pkey" PRIMARY KEY ("service_id")
);

-- CreateTable
CREATE TABLE "service_input_field" (
    "field_id" SERIAL NOT NULL,
    "service_id" INTEGER NOT NULL,
    "field_name" TEXT NOT NULL,
    "field_type" TEXT NOT NULL,
    "is_required" BOOLEAN NOT NULL,

    CONSTRAINT "service_input_field_pkey" PRIMARY KEY ("field_id")
);

-- CreateTable
CREATE TABLE "payment" (
    "payment_id" SERIAL NOT NULL,
    "wallet_id" INTEGER NOT NULL,
    "service_id" INTEGER NOT NULL,
    "agent_id" INTEGER,
    "idempotency_key" TEXT NOT NULL,
    "bill_amount" DECIMAL(12,2) NOT NULL,
    "service_fee" DECIMAL(12,2) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "agent_commission" DECIMAL(12,2) NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "biller_reference" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("payment_id")
);

-- CreateTable
CREATE TABLE "payment_status_history" (
    "history_id" SERIAL NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "old_status" "PaymentStatus",
    "new_status" "PaymentStatus" NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_status_history_pkey" PRIMARY KEY ("history_id")
);

-- CreateTable
CREATE TABLE "biller_callback" (
    "callback_id" SERIAL NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "callback_status" "CallbackStatus" NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "biller_callback_pkey" PRIMARY KEY ("callback_id")
);

-- CreateTable
CREATE TABLE "agent" (
    "agent_id" SERIAL NOT NULL,
    "account_id" INTEGER NOT NULL,

    CONSTRAINT "agent_pkey" PRIMARY KEY ("agent_id")
);

-- CreateTable
CREATE TABLE "fee_rule" (
    "fee_rule_id" SERIAL NOT NULL,
    "service_id" INTEGER NOT NULL,
    "fee_type" "FeeType" NOT NULL,
    "fee_value" DECIMAL(12,4) NOT NULL,

    CONSTRAINT "fee_rule_pkey" PRIMARY KEY ("fee_rule_id")
);

-- CreateTable
CREATE TABLE "promotion" (
    "promotion_id" SERIAL NOT NULL,
    "biller_id" INTEGER NOT NULL,
    "discount_value" DECIMAL(12,4) NOT NULL,
    "start_date" TIMESTAMPTZ(6) NOT NULL,
    "end_date" TIMESTAMPTZ(6) NOT NULL,
    "is_active" BOOLEAN NOT NULL,

    CONSTRAINT "promotion_pkey" PRIMARY KEY ("promotion_id")
);

-- CreateTable
CREATE TABLE "refund_request" (
    "refund_request_id" SERIAL NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "support_account_id" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RefundRequestStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refund_request_pkey" PRIMARY KEY ("refund_request_id")
);

-- CreateTable
CREATE TABLE "notification" (
    "notification_id" SERIAL NOT NULL,
    "account_id" INTEGER NOT NULL,
    "payment_id" INTEGER,
    "channel" "NotificationChannel" NOT NULL,
    "message" TEXT NOT NULL,
    "delivery_status" "NotificationDeliveryStatus" NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("notification_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_phone_key" ON "account"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "account_email_key" ON "account"("email");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_account_id_key" ON "wallet"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_idempotency_key_key" ON "payment"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "biller_callback_external_event_id_key" ON "biller_callback"("external_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_account_id_key" ON "agent"("account_id");

-- AddForeignKey
ALTER TABLE "wallet" ADD CONSTRAINT "wallet_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "account"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallet"("wallet_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_top_up_id_fkey" FOREIGN KEY ("top_up_id") REFERENCES "top_up"("top_up_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "top_up" ADD CONSTRAINT "top_up_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallet"("wallet_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service" ADD CONSTRAINT "service_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "biller"("biller_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_input_field" ADD CONSTRAINT "service_input_field_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "service"("service_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallet"("wallet_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "service"("service_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agent"("agent_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_status_history" ADD CONSTRAINT "payment_status_history_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "biller_callback" ADD CONSTRAINT "biller_callback_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent" ADD CONSTRAINT "agent_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "account"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_rule" ADD CONSTRAINT "fee_rule_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "service"("service_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion" ADD CONSTRAINT "promotion_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "biller"("biller_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_support_account_id_fkey" FOREIGN KEY ("support_account_id") REFERENCES "account"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "account"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE SET NULL ON UPDATE CASCADE;
