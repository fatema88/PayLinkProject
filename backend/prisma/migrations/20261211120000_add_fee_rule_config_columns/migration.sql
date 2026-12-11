ALTER TABLE "fee_rule"
ADD COLUMN "min_fee" DECIMAL(12,4),
ADD COLUMN "tier_threshold" DECIMAL(12,4),
ADD COLUMN "tier_high_value" DECIMAL(12,4);

INSERT INTO "fee_rule" ("service_id", "fee_type", "fee_value")
SELECT s."service_id", 'Fixed'::"FeeType", 2.50
FROM "service" s
JOIN "biller" b ON b."biller_id" = s."biller_id"
WHERE b."name" = 'ElectroCo'
  AND s."service_name" = 'Electricity'
  AND NOT EXISTS (
    SELECT 1 FROM "fee_rule" fr WHERE fr."service_id" = s."service_id"
  );

INSERT INTO "fee_rule" ("service_id", "fee_type", "fee_value")
SELECT s."service_id", 'Fixed'::"FeeType", 2.50
FROM "service" s
JOIN "biller" b ON b."biller_id" = s."biller_id"
WHERE b."name" = 'AquaCo'
  AND s."service_name" = 'Water'
  AND NOT EXISTS (
    SELECT 1 FROM "fee_rule" fr WHERE fr."service_id" = s."service_id"
  );

INSERT INTO "fee_rule" ("service_id", "fee_type", "fee_value", "min_fee")
SELECT s."service_id", 'Percentage'::"FeeType", 1.5, 1.00
FROM "service" s
JOIN "biller" b ON b."biller_id" = s."biller_id"
WHERE b."name" = 'TopUpNet'
  AND s."service_name" = 'Mobile top-up'
  AND NOT EXISTS (
    SELECT 1 FROM "fee_rule" fr WHERE fr."service_id" = s."service_id"
  );
