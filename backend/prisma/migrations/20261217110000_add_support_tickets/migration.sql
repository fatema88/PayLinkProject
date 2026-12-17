CREATE TYPE "SupportTicketStatus" AS ENUM ('Open', 'Answered');

CREATE TABLE "support_ticket" (
    "ticket_id" SERIAL NOT NULL,
    "customer_account_id" INTEGER NOT NULL,
    "subject" VARCHAR(160) NOT NULL,
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'Open',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "support_ticket_pkey" PRIMARY KEY ("ticket_id")
);

CREATE TABLE "support_message" (
    "message_id" SERIAL NOT NULL,
    "ticket_id" INTEGER NOT NULL,
    "sender_account_id" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "support_message_pkey" PRIMARY KEY ("message_id")
);

CREATE INDEX "support_ticket_customer_account_id_updated_at_idx"
ON "support_ticket"("customer_account_id", "updated_at");

CREATE INDEX "support_ticket_status_updated_at_idx"
ON "support_ticket"("status", "updated_at");

CREATE INDEX "support_message_ticket_id_created_at_idx"
ON "support_message"("ticket_id", "created_at");

ALTER TABLE "support_ticket"
ADD CONSTRAINT "support_ticket_customer_account_id_fkey"
FOREIGN KEY ("customer_account_id") REFERENCES "account"("account_id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "support_message"
ADD CONSTRAINT "support_message_ticket_id_fkey"
FOREIGN KEY ("ticket_id") REFERENCES "support_ticket"("ticket_id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "support_message"
ADD CONSTRAINT "support_message_sender_account_id_fkey"
FOREIGN KEY ("sender_account_id") REFERENCES "account"("account_id")
ON DELETE RESTRICT ON UPDATE CASCADE;
