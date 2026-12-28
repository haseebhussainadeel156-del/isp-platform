-- Phase 2 — Stage E: Catalog Foundation (Areas, Packages, RADIUS Policies, Allocations, Pricing)
-- Expand-only migration; every tenant-scoped table enables PostgreSQL RLS using app_tenant_id().

-- Enums
CREATE TYPE "AreaType" AS ENUM ('REGION', 'CITY', 'ZONE', 'STREET', 'OTHER');
CREATE TYPE "AreaStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "CatalogRecordStatus" AS ENUM ('ACTIVE', 'ARCHIVED');
CREATE TYPE "CatalogVersionState" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');
CREATE TYPE "PackageServiceType" AS ENUM ('PPPOE', 'HOTSPOT', 'STATIC_IP', 'DHCP', 'FTTH', 'OTHER');
CREATE TYPE "PackageVisibility" AS ENUM ('PUBLIC', 'INTERNAL', 'PARTNER_ONLY');
CREATE TYPE "PackageApplyMode" AS ENUM ('NEW_PURCHASES_ONLY', 'NEXT_RENEWAL', 'IMMEDIATE_POLICY', 'CONTROLLED_MIGRATION');
CREATE TYPE "BillingCycleType" AS ENUM ('FIXED_DAYS', 'CALENDAR_MONTH', 'FIXED_DATE_EXPIRY');
CREATE TYPE "QuotaExhaustionBehavior" AS ENUM ('THROTTLE', 'DISCONNECT', 'REDIRECT', 'NOTIFY_ONLY');
CREATE TYPE "ExpiredBehavior" AS ENUM ('RESTRICT', 'DISCONNECT', 'REDIRECT');
CREATE TYPE "AllocationOverlapStrategy" AS ENUM ('HIGHEST_PRIORITY', 'MOST_SPECIFIC', 'LOWEST_RATE');

-- E1 — Areas & geography
CREATE TABLE "areas" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "area_type" "AreaType" NOT NULL DEFAULT 'ZONE',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "status" "AreaStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "areas_tenant_id_code_key" ON "areas"("tenant_id", "code");
CREATE INDEX "areas_tenant_id_parent_id_idx" ON "areas"("tenant_id", "parent_id");

ALTER TABLE "areas"
    ADD CONSTRAINT "areas_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "areas"
    ADD CONSTRAINT "areas_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "area_groups" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "area_groups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "area_groups_tenant_id_code_key" ON "area_groups"("tenant_id", "code");
CREATE INDEX "area_groups_tenant_id_idx" ON "area_groups"("tenant_id");

ALTER TABLE "area_groups"
    ADD CONSTRAINT "area_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "area_group_members" (
    "tenant_id" UUID NOT NULL,
    "area_group_id" UUID NOT NULL,
    "area_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "area_group_members_pkey" PRIMARY KEY ("area_group_id", "area_id")
);

CREATE INDEX "area_group_members_tenant_id_idx" ON "area_group_members"("tenant_id");
CREATE INDEX "area_group_members_tenant_id_area_id_idx" ON "area_group_members"("tenant_id", "area_id");

ALTER TABLE "area_group_members"
    ADD CONSTRAINT "area_group_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "area_group_members"
    ADD CONSTRAINT "area_group_members_area_group_id_fkey" FOREIGN KEY ("area_group_id") REFERENCES "area_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "area_group_members"
    ADD CONSTRAINT "area_group_members_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "staff_area_scopes" (
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "area_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "staff_area_scopes_pkey" PRIMARY KEY ("membership_id", "area_id")
);

CREATE INDEX "staff_area_scopes_tenant_id_idx" ON "staff_area_scopes"("tenant_id");
CREATE INDEX "staff_area_scopes_tenant_id_area_id_idx" ON "staff_area_scopes"("tenant_id", "area_id");

ALTER TABLE "staff_area_scopes"
    ADD CONSTRAINT "staff_area_scopes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staff_area_scopes"
    ADD CONSTRAINT "staff_area_scopes_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "user_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_area_scopes"
    ADD CONSTRAINT "staff_area_scopes_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- E3 — RADIUS policies & versions
CREATE TABLE "radius_policies" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "CatalogRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "overlap_strategy" "AllocationOverlapStrategy" NOT NULL DEFAULT 'HIGHEST_PRIORITY',
    "min_debounce_seconds" INTEGER NOT NULL DEFAULT 300,
    "fallback_rate" JSONB,
    "latest_version_number" INTEGER NOT NULL DEFAULT 1,
    "published_version_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "radius_policies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "radius_policies_tenant_id_code_key" ON "radius_policies"("tenant_id", "code");
CREATE INDEX "radius_policies_tenant_id_idx" ON "radius_policies"("tenant_id");

ALTER TABLE "radius_policies"
    ADD CONSTRAINT "radius_policies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "radius_policy_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "state" "CatalogVersionState" NOT NULL DEFAULT 'DRAFT',
    "spec" JSONB NOT NULL,
    "preview_snapshot" JSONB,
    "preview_digest" TEXT,
    "previewed_at" TIMESTAMPTZ(6),
    "previewed_by_user_id" UUID,
    "published_at" TIMESTAMPTZ(6),
    "published_by_user_id" UUID,
    "change_notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "radius_policy_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "radius_policy_versions_policy_id_version_number_key" ON "radius_policy_versions"("policy_id", "version_number");
CREATE INDEX "radius_policy_versions_tenant_id_idx" ON "radius_policy_versions"("tenant_id");

ALTER TABLE "radius_policy_versions"
    ADD CONSTRAINT "radius_policy_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "radius_policy_versions"
    ADD CONSTRAINT "radius_policy_versions_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "radius_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- E4 — Dynamic time/day allocation rules
CREATE TABLE "allocation_rules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "days_of_week" INTEGER[] NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 10,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "download_kbps" INTEGER NOT NULL,
    "upload_kbps" INTEGER NOT NULL,
    "burst_download_kbps" INTEGER,
    "burst_upload_kbps" INTEGER,
    "queue_priority" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "allocation_rules_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "allocation_rules_tenant_id_policy_id_idx" ON "allocation_rules"("tenant_id", "policy_id");

ALTER TABLE "allocation_rules"
    ADD CONSTRAINT "allocation_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "allocation_rules"
    ADD CONSTRAINT "allocation_rules_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "radius_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- E2 — Packages & versions
CREATE TABLE "packages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "service_type" "PackageServiceType" NOT NULL DEFAULT 'PPPOE',
    "visibility" "PackageVisibility" NOT NULL DEFAULT 'PUBLIC',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(6),
    "latest_version_number" INTEGER NOT NULL DEFAULT 1,
    "published_version_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "packages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "packages_tenant_id_code_key" ON "packages"("tenant_id", "code");
CREATE INDEX "packages_tenant_id_idx" ON "packages"("tenant_id");

ALTER TABLE "packages"
    ADD CONSTRAINT "packages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "package_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "state" "CatalogVersionState" NOT NULL DEFAULT 'DRAFT',
    "apply_mode" "PackageApplyMode" NOT NULL DEFAULT 'NEW_PURCHASES_ONLY',
    "billing_cycle_type" "BillingCycleType" NOT NULL DEFAULT 'CALENDAR_MONTH',
    "billing_cycle_days" INTEGER,
    "fixed_expiry_day" INTEGER,
    "fixed_expiry_month" INTEGER,
    "renewal_limit" INTEGER,
    "trial_eligible" BOOLEAN NOT NULL DEFAULT false,
    "grace_days" INTEGER NOT NULL DEFAULT 0,
    "download_kbps" INTEGER NOT NULL,
    "upload_kbps" INTEGER NOT NULL,
    "burst_download_kbps" INTEGER,
    "burst_upload_kbps" INTEGER,
    "burst_threshold_download_kbps" INTEGER,
    "burst_threshold_upload_kbps" INTEGER,
    "burst_time_seconds" INTEGER,
    "priority" INTEGER NOT NULL DEFAULT 8,
    "data_quota_mb" BIGINT,
    "session_time_quota_minutes" INTEGER,
    "quota_exhaustion_behavior" "QuotaExhaustionBehavior" NOT NULL DEFAULT 'THROTTLE',
    "expired_behavior" "ExpiredBehavior" NOT NULL DEFAULT 'RESTRICT',
    "radius_policy_version_id" UUID,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "standard_retail_minor" BIGINT NOT NULL,
    "base_cost_minor" BIGINT NOT NULL DEFAULT 0,
    "installation_fee_minor" BIGINT NOT NULL DEFAULT 0,
    "deposit_minor" BIGINT NOT NULL DEFAULT 0,
    "renewal_charge_minor" BIGINT,
    "tax_fee_rules" JSONB NOT NULL DEFAULT '[]',
    "eligible_branch_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "eligible_area_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "snapshot" JSONB,
    "change_notes" TEXT,
    "published_at" TIMESTAMPTZ(6),
    "published_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "package_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "package_versions_package_id_version_number_key" ON "package_versions"("package_id", "version_number");
CREATE INDEX "package_versions_tenant_id_idx" ON "package_versions"("tenant_id");

ALTER TABLE "package_versions"
    ADD CONSTRAINT "package_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "package_versions"
    ADD CONSTRAINT "package_versions_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "package_versions"
    ADD CONSTRAINT "package_versions_radius_policy_version_id_fkey" FOREIGN KEY ("radius_policy_version_id") REFERENCES "radius_policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- E5 — Price layer wiring (C-18 / C-19)
CREATE TABLE "reseller_package_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reseller_ref" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "wholesale_minor" BIGINT NOT NULL,
    "reseller_retail_minor" BIGINT,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "reason" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reseller_package_assignments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "reseller_package_assignments_tenant_id_reseller_ref_package_idx"
    ON "reseller_package_assignments"("tenant_id", "reseller_ref", "package_id", "effective_from");

ALTER TABLE "reseller_package_assignments"
    ADD CONSTRAINT "reseller_package_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reseller_package_assignments"
    ADD CONSTRAINT "reseller_package_assignments_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "customer_price_agreements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_ref" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "reseller_ref" UUID,
    "agreed_retail_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "is_admin_override" BOOLEAN NOT NULL DEFAULT false,
    "override_reason" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customer_price_agreements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "customer_price_agreements_tenant_id_subscriber_ref_package__idx"
    ON "customer_price_agreements"("tenant_id", "subscriber_ref", "package_id", "effective_from");

ALTER TABLE "customer_price_agreements"
    ADD CONSTRAINT "customer_price_agreements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_price_agreements"
    ADD CONSTRAINT "customer_price_agreements_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Row-Level Security & Least-Privilege Grants for isp_app
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  stage_e_tables TEXT[] := ARRAY[
    'areas',
    'area_groups',
    'area_group_members',
    'staff_area_scopes',
    'radius_policies',
    'radius_policy_versions',
    'allocation_rules',
    'packages',
    'package_versions',
    'reseller_package_assignments',
    'customer_price_agreements'
  ];
BEGIN
  FOREACH tbl IN ARRAY stage_e_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id())',
      tbl
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "areas",
      "area_groups",
      "area_group_members",
      "staff_area_scopes",
      "radius_policies",
      "radius_policy_versions",
      "allocation_rules",
      "packages",
      "package_versions",
      "reseller_package_assignments",
      "customer_price_agreements"
      TO isp_app;
  END IF;
END
$$;
