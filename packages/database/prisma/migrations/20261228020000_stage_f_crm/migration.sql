-- Phase 2 — Stage F: Subscriber CRM, Service Lifecycle, Bulk Operations & Import/Export
-- Expand-only migration; every tenant-scoped table enables PostgreSQL RLS using app_tenant_id().

CREATE TYPE "SubscriberType" AS ENUM ('INDIVIDUAL', 'BUSINESS');
CREATE TYPE "SubscriberStatus" AS ENUM ('PROSPECT', 'ACTIVE', 'SUSPENDED', 'TERMINATED');
CREATE TYPE "BillingType" AS ENUM ('PREPAID', 'POSTPAID');
CREATE TYPE "ServiceStatus" AS ENUM ('DRAFT', 'PENDING_PROVISIONING', 'ACTIVE', 'GRACE', 'SUSPENDED', 'EXPIRED', 'FAILED', 'TERMINATED');
CREATE TYPE "InvoiceBehavior" AS ENUM ('NONE_PHASE_2', 'DRAFT_INVOICE_PHASE_3', 'PAID_REQUIRED_PHASE_3');
CREATE TYPE "ProvisionStatus" AS ENUM ('NOT_REQUESTED', 'QUEUED', 'SUCCEEDED', 'FAILED');
CREATE TYPE "CustomFieldEntityType" AS ENUM ('SUBSCRIBER', 'SERVICE');
CREATE TYPE "CustomFieldDataType" AS ENUM ('TEXT', 'NUMBER', 'BOOLEAN', 'DATE', 'SELECT');
CREATE TYPE "BulkJobType" AS ENUM ('BULK_OWNER_CHANGE', 'BULK_SUSPEND', 'BULK_TERMINATE');
CREATE TYPE "BulkJobStatus" AS ENUM ('PREVIEW', 'RUNNING', 'COMPLETED', 'PARTIAL', 'CANCELLED', 'FAILED');
CREATE TYPE "BulkJobItemStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED');
CREATE TYPE "ImportDuplicatePolicy" AS ENUM ('REJECT', 'UPDATE', 'SKIP');
CREATE TYPE "ImportJobStatus" AS ENUM ('VALIDATED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');
CREATE TYPE "ImportRowValidationStatus" AS ENUM ('VALID', 'WARNING', 'INVALID');
CREATE TYPE "ImportRowExecStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'UPDATED', 'SKIPPED', 'FAILED');
CREATE TYPE "ExportJobStatus" AS ENUM ('PENDING', 'READY', 'EXPIRED', 'FAILED');

CREATE TABLE "subscribers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "type" "SubscriberType" NOT NULL DEFAULT 'INDIVIDUAL',
    "display_name" TEXT NOT NULL,
    "legal_name" TEXT,
    "company_name" TEXT,
    "email" TEXT,
    "email_normalized" TEXT,
    "phone" TEXT NOT NULL,
    "phone_normalized" TEXT NOT NULL,
    "secondary_phone" TEXT,
    "identity_type" TEXT,
    "identity_number" TEXT,
    "identity_normalized" TEXT,
    "identity_verified" BOOLEAN NOT NULL DEFAULT false,
    "preferred_language" TEXT,
    "timezone" TEXT,
    "branch_id" UUID,
    "area_id" UUID,
    "owner_membership_id" UUID,
    "partner_ref" UUID,
    "acquisition_source" TEXT,
    "billing_address" JSONB,
    "install_address" JSONB,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "billing_type" "BillingType" NOT NULL DEFAULT 'PREPAID',
    "tax_exempt" BOOLEAN NOT NULL DEFAULT false,
    "credit_terms_days" INTEGER NOT NULL DEFAULT 0,
    "deposit_minor" BIGINT NOT NULL DEFAULT 0,
    "status" "SubscriberStatus" NOT NULL DEFAULT 'PROSPECT',
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "terminated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "subscribers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscribers_tenant_id_reference_key" ON "subscribers"("tenant_id", "reference");
CREATE INDEX "subscribers_tenant_id_status_idx" ON "subscribers"("tenant_id", "status");
CREATE INDEX "subscribers_tenant_id_branch_id_idx" ON "subscribers"("tenant_id", "branch_id");
CREATE INDEX "subscribers_tenant_id_area_id_idx" ON "subscribers"("tenant_id", "area_id");
CREATE INDEX "subscribers_tenant_id_phone_normalized_idx" ON "subscribers"("tenant_id", "phone_normalized");
CREATE INDEX "subscribers_tenant_id_email_normalized_idx" ON "subscribers"("tenant_id", "email_normalized");
CREATE INDEX "subscribers_tenant_id_identity_normalized_idx" ON "subscribers"("tenant_id", "identity_normalized");

ALTER TABLE "subscribers"
    ADD CONSTRAINT "subscribers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "subscriber_services" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "package_version_id" UUID NOT NULL,
    "package_snapshot" JSONB NOT NULL,
    "radius_policy_version_id" UUID,
    "connection_type" "PackageServiceType" NOT NULL DEFAULT 'PPPOE',
    "username" TEXT NOT NULL,
    "username_normalized" TEXT NOT NULL,
    "credential_ref" TEXT,
    "nas_group_placeholder" TEXT,
    "status" "ServiceStatus" NOT NULL DEFAULT 'DRAFT',
    "provision_status" "ProvisionStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
    "invoice_behavior" "InvoiceBehavior" NOT NULL DEFAULT 'NONE_PHASE_2',
    "billing_cycle_type" "BillingCycleType" NOT NULL DEFAULT 'CALENDAR_MONTH',
    "anchor_day" INTEGER,
    "current_period_start" TIMESTAMPTZ(6),
    "current_period_end" TIMESTAMPTZ(6),
    "grace_ends_at" TIMESTAMPTZ(6),
    "auto_renew" BOOLEAN NOT NULL DEFAULT false,
    "agreed_monthly_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "last_reconciled_at" TIMESTAMPTZ(6),
    "suspended_reason" TEXT,
    "terminated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "subscriber_services_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscriber_services_tenant_id_username_normalized_key" ON "subscriber_services"("tenant_id", "username_normalized");
CREATE INDEX "subscriber_services_tenant_id_subscriber_id_idx" ON "subscriber_services"("tenant_id", "subscriber_id");
CREATE INDEX "subscriber_services_tenant_id_status_idx" ON "subscriber_services"("tenant_id", "status");

ALTER TABLE "subscriber_services"
    ADD CONSTRAINT "subscriber_services_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscriber_services"
    ADD CONSTRAINT "subscriber_services_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "service_renewals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "days" INTEGER NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "package_version_id" UUID NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_renewals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "service_renewals_tenant_id_idempotency_key_key" ON "service_renewals"("tenant_id", "idempotency_key");
CREATE UNIQUE INDEX "service_renewals_service_id_period_key_key" ON "service_renewals"("service_id", "period_key");
CREATE INDEX "service_renewals_tenant_id_service_id_idx" ON "service_renewals"("tenant_id", "service_id");

ALTER TABLE "service_renewals"
    ADD CONSTRAINT "service_renewals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_renewals"
    ADD CONSTRAINT "service_renewals_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "subscriber_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "service_state_history" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "command" TEXT NOT NULL,
    "from_state" "ServiceStatus" NOT NULL,
    "to_state" "ServiceStatus" NOT NULL,
    "reason" TEXT,
    "metadata" JSONB,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_state_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "service_state_history_tenant_id_service_id_created_at_idx" ON "service_state_history"("tenant_id", "service_id", "created_at");

ALTER TABLE "service_state_history"
    ADD CONSTRAINT "service_state_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_state_history"
    ADD CONSTRAINT "service_state_history_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "subscriber_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "custom_field_definitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" "CustomFieldEntityType" NOT NULL DEFAULT 'SUBSCRIBER',
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "field_type" "CustomFieldDataType" NOT NULL DEFAULT 'TEXT',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "validation_regex" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "custom_field_definitions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "custom_field_definitions_tenant_id_entity_type_key_key" ON "custom_field_definitions"("tenant_id", "entity_type", "key");
CREATE INDEX "custom_field_definitions_tenant_id_entity_type_idx" ON "custom_field_definitions"("tenant_id", "entity_type");

ALTER TABLE "custom_field_definitions"
    ADD CONSTRAINT "custom_field_definitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "subscriber_notes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "author_user_id" UUID,
    "body" TEXT NOT NULL,
    "is_internal" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscriber_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "subscriber_notes_tenant_id_subscriber_id_created_at_idx" ON "subscriber_notes"("tenant_id", "subscriber_id", "created_at");

ALTER TABLE "subscriber_notes"
    ADD CONSTRAINT "subscriber_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscriber_notes"
    ADD CONSTRAINT "subscriber_notes_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "subscriber_documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "doc_type" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verified_by_user_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscriber_documents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "subscriber_documents_tenant_id_subscriber_id_idx" ON "subscriber_documents"("tenant_id", "subscriber_id");

ALTER TABLE "subscriber_documents"
    ADD CONSTRAINT "subscriber_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscriber_documents"
    ADD CONSTRAINT "subscriber_documents_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "bulk_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "job_type" "BulkJobType" NOT NULL,
    "status" "BulkJobStatus" NOT NULL DEFAULT 'PREVIEW',
    "filter_snapshot" JSONB NOT NULL DEFAULT '{}',
    "target_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "payload" JSONB NOT NULL DEFAULT '{}',
    "total_count" INTEGER NOT NULL DEFAULT 0,
    "processed_count" INTEGER NOT NULL DEFAULT 0,
    "succeeded_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "cancelled_count" INTEGER NOT NULL DEFAULT 0,
    "last_checkpoint_index" INTEGER NOT NULL DEFAULT -1,
    "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" UUID,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "bulk_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bulk_jobs_tenant_id_created_at_idx" ON "bulk_jobs"("tenant_id", "created_at");

ALTER TABLE "bulk_jobs"
    ADD CONSTRAINT "bulk_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "bulk_job_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "item_index" INTEGER NOT NULL,
    "status" "BulkJobItemStatus" NOT NULL DEFAULT 'PENDING',
    "error_code" TEXT,
    "error_message" TEXT,
    "processed_at" TIMESTAMPTZ(6),
    CONSTRAINT "bulk_job_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bulk_job_items_job_id_target_id_key" ON "bulk_job_items"("job_id", "target_id");
CREATE INDEX "bulk_job_items_tenant_id_job_id_status_idx" ON "bulk_job_items"("tenant_id", "job_id", "status");

ALTER TABLE "bulk_job_items"
    ADD CONSTRAINT "bulk_job_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bulk_job_items"
    ADD CONSTRAINT "bulk_job_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "bulk_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "file_id" UUID,
    "filename" TEXT NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "template_version" TEXT NOT NULL DEFAULT 'v1',
    "duplicate_policy" "ImportDuplicatePolicy" NOT NULL DEFAULT 'REJECT',
    "column_mapping" JSONB NOT NULL DEFAULT '{}',
    "status" "ImportJobStatus" NOT NULL DEFAULT 'VALIDATED',
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "valid_rows" INTEGER NOT NULL DEFAULT 0,
    "warning_rows" INTEGER NOT NULL DEFAULT 0,
    "invalid_rows" INTEGER NOT NULL DEFAULT 0,
    "imported_rows" INTEGER NOT NULL DEFAULT 0,
    "updated_rows" INTEGER NOT NULL DEFAULT 0,
    "skipped_rows" INTEGER NOT NULL DEFAULT 0,
    "failed_rows" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "import_jobs_tenant_id_created_at_idx" ON "import_jobs"("tenant_id", "created_at");

ALTER TABLE "import_jobs"
    ADD CONSTRAINT "import_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "import_job_rows" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "raw_data" JSONB NOT NULL,
    "normalized_data" JSONB,
    "validation_status" "ImportRowValidationStatus" NOT NULL,
    "exec_status" "ImportRowExecStatus" NOT NULL DEFAULT 'PENDING',
    "errors" JSONB NOT NULL DEFAULT '[]',
    "idempotency_key" TEXT NOT NULL,
    "subscriber_id" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    CONSTRAINT "import_job_rows_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "import_job_rows_job_id_row_number_key" ON "import_job_rows"("job_id", "row_number");
CREATE UNIQUE INDEX "import_job_rows_tenant_id_idempotency_key_key" ON "import_job_rows"("tenant_id", "idempotency_key");
CREATE INDEX "import_job_rows_tenant_id_job_id_exec_status_idx" ON "import_job_rows"("tenant_id", "job_id", "exec_status");

ALTER TABLE "import_job_rows"
    ADD CONSTRAINT "import_job_rows_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "import_job_rows"
    ADD CONSTRAINT "import_job_rows_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "import_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "export_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL DEFAULT 'SUBSCRIBERS',
    "filter_snapshot" JSONB NOT NULL DEFAULT '{}',
    "branch_scope_id" UUID,
    "status" "ExportJobStatus" NOT NULL DEFAULT 'PENDING',
    "file_id" UUID,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "download_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "export_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "export_jobs_tenant_id_created_at_idx" ON "export_jobs"("tenant_id", "created_at");

ALTER TABLE "export_jobs"
    ADD CONSTRAINT "export_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-Level Security & Least-Privilege Grants for isp_app
DO $$
DECLARE
  tbl TEXT;
  stage_f_tables TEXT[] := ARRAY[
    'subscribers',
    'subscriber_services',
    'service_renewals',
    'service_state_history',
    'custom_field_definitions',
    'subscriber_notes',
    'subscriber_documents',
    'bulk_jobs',
    'bulk_job_items',
    'import_jobs',
    'import_job_rows',
    'export_jobs'
  ];
BEGIN
  FOREACH tbl IN ARRAY stage_f_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id())',
      tbl
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "subscribers",
      "subscriber_services",
      "service_renewals",
      "service_state_history",
      "custom_field_definitions",
      "subscriber_notes",
      "subscriber_documents",
      "bulk_jobs",
      "bulk_job_items",
      "import_jobs",
      "import_job_rows",
      "export_jobs"
      TO isp_app;
  END IF;
END
$$;
