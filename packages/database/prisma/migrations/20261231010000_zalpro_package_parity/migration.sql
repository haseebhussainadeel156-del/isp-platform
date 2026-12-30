-- Zalpro package & subscription parity (expand-only, safe defaults).
-- Adds invoice description, billing type/auto-renew/auto-pay defaults, duration unit,
-- fixed expiry accounting/time, remaining days/volume/session carryover flags,
-- dynamic bandwidth toggle, independent data/session quota actions & FUP limits,
-- self-activation, reseller rollout flag, and optional FUP RADIUS policy reference.

CREATE TYPE "DurationUnit" AS ENUM ('HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR');
CREATE TYPE "ExpiryAccountingMode" AS ENUM ('DAILY', 'HOURLY');

ALTER TABLE "package_versions"
    ADD COLUMN "invoice_description" TEXT,
    ADD COLUMN "default_billing_type" "BillingType" NOT NULL DEFAULT 'PREPAID',
    ADD COLUMN "auto_renew_default" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "auto_payment_default" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "allow_self_activation" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "apply_to_resellers" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "duration_value" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "duration_unit" "DurationUnit" NOT NULL DEFAULT 'MONTH',
    ADD COLUMN "fixed_expiry_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "fixed_expiry_accounting" "ExpiryAccountingMode",
    ADD COLUMN "fixed_expiry_time" TEXT,
    ADD COLUMN "add_remaining_days" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "bandwidth_allocation_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "add_remaining_volumes" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "data_quota_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "data_quota_exceed_action" "QuotaExhaustionBehavior" NOT NULL DEFAULT 'DISCONNECT',
    ADD COLUMN "fup_data_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "fup_data_quota_mb" BIGINT,
    ADD COLUMN "fup_data_download_kbps" INTEGER,
    ADD COLUMN "fup_data_upload_kbps" INTEGER,
    ADD COLUMN "add_remaining_session" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "session_quota_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "session_quota_exceed_action" "QuotaExhaustionBehavior" NOT NULL DEFAULT 'DISCONNECT',
    ADD COLUMN "session_fup_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "session_fup_download_kbps" INTEGER,
    ADD COLUMN "session_fup_upload_kbps" INTEGER,
    ADD COLUMN "fup_radius_policy_version_id" UUID;

ALTER TABLE "package_versions"
    ADD CONSTRAINT "package_versions_fup_radius_policy_version_id_fkey"
    FOREIGN KEY ("fup_radius_policy_version_id") REFERENCES "radius_policy_versions"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill toggle flags cleanly for existing rows that already configured quotas.
UPDATE "package_versions"
SET "data_quota_enabled" = true
WHERE "data_quota_mb" IS NOT NULL;

UPDATE "package_versions"
SET "session_quota_enabled" = true
WHERE "session_time_quota_minutes" IS NOT NULL;

UPDATE "package_versions"
SET "fixed_expiry_enabled" = true
WHERE "billing_cycle_type" = 'FIXED_DATE_EXPIRY';

UPDATE "package_versions"
SET "duration_value" = "billing_cycle_days",
    "duration_unit" = 'DAY'
WHERE "billing_cycle_type" = 'FIXED_DAYS'
  AND "billing_cycle_days" IS NOT NULL;

ALTER TABLE "subscriptions"
    ADD COLUMN "auto_pay" BOOLEAN NOT NULL DEFAULT false;
