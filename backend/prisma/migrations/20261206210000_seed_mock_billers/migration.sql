INSERT INTO "biller" ("name", "status")
SELECT 'ElectroCo', 'Active'::"BillerStatus"
WHERE NOT EXISTS (SELECT 1 FROM "biller" WHERE "name" = 'ElectroCo');

INSERT INTO "biller" ("name", "status")
SELECT 'AquaCo', 'Active'::"BillerStatus"
WHERE NOT EXISTS (SELECT 1 FROM "biller" WHERE "name" = 'AquaCo');

INSERT INTO "biller" ("name", "status")
SELECT 'TopUpNet', 'Active'::"BillerStatus"
WHERE NOT EXISTS (SELECT 1 FROM "biller" WHERE "name" = 'TopUpNet');

INSERT INTO "service" ("biller_id", "service_name", "min_amount", "max_amount", "status")
SELECT b."biller_id", 'Electricity', 5.00, 10000.00, 'Active'::"ServiceStatus"
FROM "biller" b
WHERE b."name" = 'ElectroCo'
  AND NOT EXISTS (SELECT 1 FROM "service" s WHERE s."biller_id" = b."biller_id");

INSERT INTO "service" ("biller_id", "service_name", "min_amount", "max_amount", "status")
SELECT b."biller_id", 'Water', 5.00, 10000.00, 'Active'::"ServiceStatus"
FROM "biller" b
WHERE b."name" = 'AquaCo'
  AND NOT EXISTS (SELECT 1 FROM "service" s WHERE s."biller_id" = b."biller_id");

INSERT INTO "service" ("biller_id", "service_name", "min_amount", "max_amount", "status")
SELECT b."biller_id", 'Mobile top-up', 5.00, 10000.00, 'Active'::"ServiceStatus"
FROM "biller" b
WHERE b."name" = 'TopUpNet'
  AND NOT EXISTS (SELECT 1 FROM "service" s WHERE s."biller_id" = b."biller_id");

INSERT INTO "service_input_field" ("service_id", "field_name", "field_type", "is_required")
SELECT s."service_id", 'meterNumber', 'string', TRUE
FROM "service" s JOIN "biller" b USING ("biller_id")
WHERE b."name" = 'ElectroCo'
  AND NOT EXISTS (SELECT 1 FROM "service_input_field" f WHERE f."service_id" = s."service_id");

INSERT INTO "service_input_field" ("service_id", "field_name", "field_type", "is_required")
SELECT s."service_id", 'waterAccountNumber', 'string', TRUE
FROM "service" s JOIN "biller" b USING ("biller_id")
WHERE b."name" = 'AquaCo'
  AND NOT EXISTS (SELECT 1 FROM "service_input_field" f WHERE f."service_id" = s."service_id");

INSERT INTO "service_input_field" ("service_id", "field_name", "field_type", "is_required")
SELECT s."service_id", 'phoneNumber', 'string', TRUE
FROM "service" s JOIN "biller" b USING ("biller_id")
WHERE b."name" = 'TopUpNet'
  AND NOT EXISTS (SELECT 1 FROM "service_input_field" f WHERE f."service_id" = s."service_id");