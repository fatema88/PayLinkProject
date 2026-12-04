CREATE TABLE "audit_record" (
    "audit_record_id" SERIAL NOT NULL,
    "actor_account_id" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_record_pkey" PRIMARY KEY ("audit_record_id")
);

CREATE INDEX "audit_record_actor_account_id_created_at_idx"
    ON "audit_record"("actor_account_id", "created_at");

CREATE INDEX "audit_record_entity_type_entity_id_idx"
    ON "audit_record"("entity_type", "entity_id");

ALTER TABLE "audit_record"
    ADD CONSTRAINT "audit_record_actor_account_id_fkey"
    FOREIGN KEY ("actor_account_id") REFERENCES "account"("account_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
