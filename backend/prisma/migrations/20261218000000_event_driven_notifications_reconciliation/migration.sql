CREATE TABLE "outbox_event" (
    "id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "deduplication_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publish_attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "lease_expires_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(100),

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "outbox_event_deduplication_key_key"
ON "outbox_event"("deduplication_key");

CREATE INDEX "outbox_event_published_at_next_attempt_at_lease_expires_at_idx"
ON "outbox_event"("published_at", "next_attempt_at", "lease_expires_at");

ALTER TABLE "notification"
ADD COLUMN "source_event_id" UUID;

CREATE UNIQUE INDEX "notification_source_event_id_channel_key"
ON "notification"("source_event_id", "channel");

CREATE TABLE "reconciliation_event" (
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_event_pkey" PRIMARY KEY ("event_id")
);

CREATE INDEX "reconciliation_event_event_type_received_at_idx"
ON "reconciliation_event"("event_type", "received_at");

CREATE INDEX "reconciliation_event_aggregate_type_aggregate_id_occurred_at_idx"
ON "reconciliation_event"("aggregate_type", "aggregate_id", "occurred_at");

ALTER TABLE "settlement_file"
ADD COLUMN "content_hash" CHAR(64);

CREATE UNIQUE INDEX "settlement_file_content_hash_key"
ON "settlement_file"("content_hash");
