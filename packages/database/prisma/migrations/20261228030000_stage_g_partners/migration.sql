-- Phase 2 — Stage G: Partner Hierarchy (Model A), Wallet Shell, Saved Views & Search Indexes
-- Expand-only migration; every tenant-scoped table enables PostgreSQL RLS using app_tenant_id().

CREATE TYPE "PartnerTier" AS ENUM ('FRANCHISE', 'DEALER', 'SUB_DEALER');
CREATE TYPE "PartnerStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'INACTIVE');
CREATE TYPE "WalletJournalLineType" AS ENUM (
  'DEPOSIT',
  'TRANSFER',
  'WHOLESALE_DEBIT',
  'MARGIN_CREDIT',
  'IOU_CHARGE',
  'IOU_REPAYMENT',
  'HOLD',
  'RELEASE',
  'REVERSAL',
  'ADJUSTMENT'
);
CREATE TYPE "SavedViewEntityType" AS ENUM ('SUBSCRIBERS', 'PACKAGES', 'PARTNERS');
CREATE TYPE "SavedViewScope" AS ENUM ('PERSONAL', 'SHARED_TENANT', 'SHARED_BRANCH');

CREATE TABLE "partners" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "parent_partner_id" UUID,
    "tier" "PartnerTier" NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "PartnerStatus" NOT NULL DEFAULT 'ACTIVE',
    "branch_id" UUID,
    "membership_id" UUID,
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "partners_tenant_id_code_key" ON "partners"("tenant_id", "code");
CREATE INDEX "partners_tenant_id_parent_partner_id_idx" ON "partners"("tenant_id", "parent_partner_id");
CREATE INDEX "partners_tenant_id_tier_idx" ON "partners"("tenant_id", "tier");

ALTER TABLE "partners"
    ADD CONSTRAINT "partners_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "partners"
    ADD CONSTRAINT "partners_parent_partner_id_fkey" FOREIGN KEY ("parent_partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "partner_wallets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "available_balance_minor" BIGINT NOT NULL DEFAULT 0,
    "pending_balance_minor" BIGINT NOT NULL DEFAULT 0,
    "held_balance_minor" BIGINT NOT NULL DEFAULT 0,
    "iou_balance_minor" BIGINT NOT NULL DEFAULT 0,
    "iou_cap_minor" BIGINT NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "partner_wallets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "partner_wallets_partner_id_key" ON "partner_wallets"("partner_id");
CREATE INDEX "partner_wallets_tenant_id_idx" ON "partner_wallets"("tenant_id");

ALTER TABLE "partner_wallets"
    ADD CONSTRAINT "partner_wallets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "partner_wallets"
    ADD CONSTRAINT "partner_wallets_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "wallet_journal_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "entry_group_id" UUID NOT NULL,
    "line_type" "WalletJournalLineType" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "pending_until" TIMESTAMPTZ(6),
    "released_at" TIMESTAMPTZ(6),
    "source_event_key" TEXT,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wallet_journal_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "wallet_journal_lines_tenant_id_source_event_key_key" ON "wallet_journal_lines"("tenant_id", "source_event_key");
CREATE INDEX "wallet_journal_lines_tenant_id_wallet_id_created_at_idx" ON "wallet_journal_lines"("tenant_id", "wallet_id", "created_at");

ALTER TABLE "wallet_journal_lines"
    ADD CONSTRAINT "wallet_journal_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "wallet_journal_lines"
    ADD CONSTRAINT "wallet_journal_lines_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "partner_wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "saved_views" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" "SavedViewEntityType" NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "SavedViewScope" NOT NULL DEFAULT 'PERSONAL',
    "owner_user_id" UUID NOT NULL,
    "branch_id" UUID,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "columns" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "saved_views_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "saved_views_tenant_id_entity_type_scope_idx" ON "saved_views"("tenant_id", "entity_type", "scope");

ALTER TABLE "saved_views"
    ADD CONSTRAINT "saved_views_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- G4: B-tree prefix indexes for fast 20k+ subscriber search without needing extra extensions
CREATE INDEX IF NOT EXISTS "subscribers_tenant_display_name_lower_idx"
    ON "subscribers" ("tenant_id", lower("display_name") text_pattern_ops);
CREATE INDEX IF NOT EXISTS "subscribers_tenant_reference_lower_idx"
    ON "subscribers" ("tenant_id", lower("reference") text_pattern_ops);

-- Row-Level Security & Least-Privilege Grants for isp_app
DO $$
DECLARE
  tbl TEXT;
  stage_g_tables TEXT[] := ARRAY[
    'partners',
    'partner_wallets',
    'wallet_journal_lines',
    'saved_views'
  ];
BEGIN
  FOREACH tbl IN ARRAY stage_g_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id())',
      tbl
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "partners",
      "partner_wallets",
      "wallet_journal_lines",
      "saved_views"
      TO isp_app;
  END IF;
END
$$;
