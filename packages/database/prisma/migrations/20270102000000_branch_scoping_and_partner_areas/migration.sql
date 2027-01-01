-- Branch scoping, contact details, branch-level ledger, and per-tier unique partner areas.

-- 1. Optional contact fields on branches
ALTER TABLE "branches"
  ADD COLUMN IF NOT EXISTS "phone" TEXT,
  ADD COLUMN IF NOT EXISTS "city" TEXT,
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "notes" TEXT;

-- 2. Branch scoping column on audit_events (append-only; old rows stay NULL and visible to tenant-wide staff only)
ALTER TABLE "audit_events"
  ADD COLUMN IF NOT EXISTS "branch_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_events_branch_id_fkey') THEN
    ALTER TABLE "audit_events"
      ADD CONSTRAINT "audit_events_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "audit_events_tenant_id_branch_id_created_at_idx"
  ON "audit_events"("tenant_id", "branch_id", "created_at" DESC);

-- 3. Branch scoping column on file_objects
ALTER TABLE "file_objects"
  ADD COLUMN IF NOT EXISTS "branch_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'file_objects_branch_id_fkey') THEN
    ALTER TABLE "file_objects"
      ADD CONSTRAINT "file_objects_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "file_objects_tenant_id_branch_id_created_at_idx"
  ON "file_objects"("tenant_id", "branch_id", "created_at");

-- 4. Link areas to branches & backfill existing areas to HQ (or oldest branch in tenant)
ALTER TABLE "areas"
  ADD COLUMN IF NOT EXISTS "branch_id" UUID;

UPDATE "areas" a
SET "branch_id" = COALESCE(
  (SELECT b."id" FROM "branches" b WHERE b."tenant_id" = a."tenant_id" AND b."code" = 'HQ' LIMIT 1),
  (SELECT b."id" FROM "branches" b WHERE b."tenant_id" = a."tenant_id" ORDER BY b."created_at" ASC LIMIT 1)
)
WHERE a."branch_id" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'areas_branch_id_fkey') THEN
    ALTER TABLE "areas"
      ADD CONSTRAINT "areas_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "areas_tenant_id_branch_id_idx"
  ON "areas"("tenant_id", "branch_id");

-- 5. Add FK + index for partners.branch_id
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'partners_branch_id_fkey') THEN
    ALTER TABLE "partners"
      ADD CONSTRAINT "partners_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "partners_tenant_id_branch_id_idx"
  ON "partners"("tenant_id", "branch_id");

-- 6. Per-tier unique partner_areas table
CREATE TABLE IF NOT EXISTS "partner_areas" (
  "tenant_id" UUID NOT NULL,
  "partner_id" UUID NOT NULL,
  "area_id" UUID NOT NULL,
  "partner_tier" "PartnerTier" NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_areas_pkey" PRIMARY KEY ("partner_id", "area_id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "partner_areas_tenant_id_area_id_partner_tier_key"
  ON "partner_areas"("tenant_id", "area_id", "partner_tier");

CREATE INDEX IF NOT EXISTS "partner_areas_tenant_id_idx"
  ON "partner_areas"("tenant_id");

CREATE INDEX IF NOT EXISTS "partner_areas_tenant_id_area_id_idx"
  ON "partner_areas"("tenant_id", "area_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'partner_areas_tenant_id_fkey') THEN
    ALTER TABLE "partner_areas"
      ADD CONSTRAINT "partner_areas_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'partner_areas_partner_id_fkey') THEN
    ALTER TABLE "partner_areas"
      ADD CONSTRAINT "partner_areas_partner_id_fkey"
      FOREIGN KEY ("partner_id") REFERENCES "partners"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'partner_areas_area_id_fkey') THEN
    ALTER TABLE "partner_areas"
      ADD CONSTRAINT "partner_areas_area_id_fkey"
      FOREIGN KEY ("area_id") REFERENCES "areas"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- RLS & grants for partner_areas
ALTER TABLE "partner_areas" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "partner_areas";
CREATE POLICY tenant_isolation ON "partner_areas"
  USING ("tenant_id" = app_tenant_id())
  WITH CHECK ("tenant_id" = app_tenant_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "partner_areas" TO isp_app;
  END IF;
END $$;

-- 7. Branch scoping column on journal_entries
ALTER TABLE "journal_entries"
  ADD COLUMN IF NOT EXISTS "branch_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'journal_entries_branch_id_fkey') THEN
    ALTER TABLE "journal_entries"
      ADD CONSTRAINT "journal_entries_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "journal_entries_tenant_id_branch_id_posting_date_idx"
  ON "journal_entries"("tenant_id", "branch_id", "posting_date");
