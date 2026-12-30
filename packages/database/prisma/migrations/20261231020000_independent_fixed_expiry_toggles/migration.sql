-- Split fixed expiry accounting & time toggles so each can be enabled independently
-- (matching Zalpro where Fixed Expiry Time or Accounting can be ON without Fixed Expiry Day).

ALTER TABLE "package_versions"
    ADD COLUMN "fixed_expiry_accounting_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "fixed_expiry_time_enabled" BOOLEAN NOT NULL DEFAULT false;

UPDATE "package_versions"
SET "fixed_expiry_accounting_enabled" = true
WHERE "fixed_expiry_accounting" IS NOT NULL;

UPDATE "package_versions"
SET "fixed_expiry_time_enabled" = true
WHERE "fixed_expiry_time" IS NOT NULL;
