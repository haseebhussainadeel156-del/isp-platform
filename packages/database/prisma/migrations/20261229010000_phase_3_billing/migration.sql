-- Phase 3 — Billing & Financial Core (Stages H, I, J, K)
-- Enforces double-entry balance and append-only ledger invariants AT THE DATABASE LEVEL.

CREATE TYPE "GlAccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE', 'CONTRA');
CREATE TYPE "FiscalPeriodStatus" AS ENUM ('OPEN', 'SOFT_CLOSE', 'HARD_CLOSE');
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'GRACE', 'SUSPENDED', 'EXPIRED', 'CANCELLED');
CREATE TYPE "RenewalNoticeStatus" AS ENUM ('PLANNED', 'NOTIFIED', 'CONVERTED', 'VOIDED');
CREATE TYPE "BillingRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');
CREATE TYPE "InvoiceDocType" AS ENUM ('INVOICE', 'CREDIT_NOTE');
CREATE TYPE "InvoiceArising" AS ENUM ('PAID_RENEWAL', 'TRUST_ACTIVATION', 'MANUAL', 'ADJUSTMENT', 'RECOVERY');
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID', 'WRITTEN_OFF', 'CREDITED');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'BANK_MANUAL', 'CREDIT_APPLY', 'RECOVERY');
CREATE TYPE "PaymentStatus" AS ENUM ('SUCCEEDED', 'REVERSED', 'REFUNDED');
CREATE TYPE "CashCustodyStatus" AS ENUM ('PENDING_HANDOVER', 'CONFIRMED', 'PARTIAL', 'DISCREPANCY', 'REVERSED');
CREATE TYPE "ReconciliationStatus" AS ENUM ('OPEN', 'RESOLVED');

-- Stage H
CREATE TABLE "gl_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "account_type" "GlAccountType" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "is_system" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gl_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "gl_accounts_tenant_id_code_key" ON "gl_accounts"("tenant_id", "code");
CREATE INDEX "gl_accounts_tenant_id_idx" ON "gl_accounts"("tenant_id");
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "fiscal_periods" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "FiscalPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_user_id" UUID,
    "reopened_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "fiscal_periods_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fiscal_periods_tenant_id_code_key" ON "fiscal_periods"("tenant_id", "code");
CREATE INDEX "fiscal_periods_tenant_id_start_date_end_date_idx" ON "fiscal_periods"("tenant_id", "start_date", "end_date");
ALTER TABLE "fiscal_periods" ADD CONSTRAINT "fiscal_periods_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_number" TEXT NOT NULL,
    "posting_date" DATE NOT NULL,
    "fiscal_period_id" UUID NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT,
    "posting_key" TEXT NOT NULL,
    "legal_entity_code" TEXT NOT NULL DEFAULT 'ISP',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "description" TEXT NOT NULL,
    "reversal_of_id" UUID,
    "reversed_by_id" UUID,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "journal_entries_tenant_id_posting_key_key" ON "journal_entries"("tenant_id", "posting_key");
CREATE UNIQUE INDEX "journal_entries_tenant_id_entry_number_key" ON "journal_entries"("tenant_id", "entry_number");
CREATE INDEX "journal_entries_tenant_id_posting_date_idx" ON "journal_entries"("tenant_id", "posting_date");
CREATE INDEX "journal_entries_tenant_id_source_type_source_id_idx" ON "journal_entries"("tenant_id", "source_type", "source_id");
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_fiscal_period_id_fkey" FOREIGN KEY ("fiscal_period_id") REFERENCES "fiscal_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "debit_minor" BIGINT NOT NULL DEFAULT 0,
    "credit_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "partner_id" UUID,
    "subscriber_id" UUID,
    "invoice_id" UUID,
    "memo" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "journal_lines_one_sided_positive" CHECK (
      ("debit_minor" > 0 AND "credit_minor" = 0) OR ("credit_minor" > 0 AND "debit_minor" = 0)
    )
);
CREATE INDEX "journal_lines_tenant_id_account_id_idx" ON "journal_lines"("tenant_id", "account_id");
CREATE INDEX "journal_lines_tenant_id_partner_id_idx" ON "journal_lines"("tenant_id", "partner_id");
CREATE INDEX "journal_lines_tenant_id_subscriber_id_idx" ON "journal_lines"("tenant_id", "subscriber_id");
CREATE INDEX "journal_lines_tenant_id_invoice_id_idx" ON "journal_lines"("tenant_id", "invoice_id");
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Stage H DB-level invariants: balanced journals at COMMIT + immutable journal lines
CREATE OR REPLACE FUNCTION check_journal_balanced()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  target_id UUID;
  sum_debit BIGINT;
  sum_credit BIGINT;
  line_count INT;
BEGIN
  target_id := COALESCE(NEW.journal_entry_id, NEW.id);
  SELECT COUNT(*), COALESCE(SUM(debit_minor), 0), COALESCE(SUM(credit_minor), 0)
    INTO line_count, sum_debit, sum_credit
    FROM journal_lines
    WHERE journal_entry_id = target_id;
  IF line_count < 2 OR sum_debit <> sum_credit THEN
    RAISE EXCEPTION 'Unbalanced journal entry %: lines=%, debit=%, credit=%',
      target_id, line_count, sum_debit, sum_credit
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "journal_lines_balance_check" ON "journal_lines";
CREATE CONSTRAINT TRIGGER "journal_lines_balance_check"
  AFTER INSERT OR UPDATE OR DELETE ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_journal_balanced();

CREATE OR REPLACE FUNCTION prevent_journal_line_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'journal_lines is immutable: % is forbidden', TG_OP USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS "journal_lines_no_update" ON "journal_lines";
CREATE TRIGGER "journal_lines_no_update"
  BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_line_mutation();

-- Stage I
CREATE TABLE "tax_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "registration_number" TEXT,
    "compound" BOOLEAN NOT NULL DEFAULT false,
    "components" JSONB NOT NULL DEFAULT '[]',
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "tax_configs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tax_configs_tenant_id_key" ON "tax_configs"("tenant_id");
ALTER TABLE "tax_configs" ADD CONSTRAINT "tax_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "package_version_id" UUID NOT NULL,
    "partner_id" UUID,
    "price_snapshot" JSONB NOT NULL,
    "monthly_price_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "billing_cycle_type" "BillingCycleType" NOT NULL DEFAULT 'CALENDAR_MONTH',
    "anchor_day" INTEGER,
    "current_period_start" TIMESTAMPTZ(6) NOT NULL,
    "current_period_end" TIMESTAMPTZ(6) NOT NULL,
    "next_billing_date" DATE NOT NULL,
    "auto_renew" BOOLEAN NOT NULL DEFAULT false,
    "grace_days" INTEGER NOT NULL DEFAULT 3,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "subscriptions_tenant_id_next_billing_date_status_idx" ON "subscriptions"("tenant_id", "next_billing_date", "status");
CREATE INDEX "subscriptions_tenant_id_subscriber_id_idx" ON "subscriptions"("tenant_id", "subscriber_id");
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "renewal_notices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "target_period_key" TEXT NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "due_date" DATE NOT NULL,
    "suggested_amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "RenewalNoticeStatus" NOT NULL DEFAULT 'NOTIFIED',
    "converted_invoice_id" UUID,
    "voided_at" TIMESTAMPTZ(6),
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "renewal_notices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "renewal_notices_tenant_id_subscription_id_target_period_key_key" ON "renewal_notices"("tenant_id", "subscription_id", "target_period_key");
CREATE INDEX "renewal_notices_tenant_id_status_due_date_idx" ON "renewal_notices"("tenant_id", "status", "due_date");
ALTER TABLE "renewal_notices" ADD CONSTRAINT "renewal_notices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "renewal_notices" ADD CONSTRAINT "renewal_notices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "billing_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "run_key" TEXT NOT NULL,
    "run_date" DATE NOT NULL,
    "status" "BillingRunStatus" NOT NULL DEFAULT 'RUNNING',
    "total_items" INTEGER NOT NULL DEFAULT 0,
    "succeeded_items" INTEGER NOT NULL DEFAULT 0,
    "skipped_items" INTEGER NOT NULL DEFAULT 0,
    "failed_items" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    CONSTRAINT "billing_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "billing_runs_tenant_id_run_key_key" ON "billing_runs"("tenant_id", "run_key");
CREATE INDEX "billing_runs_tenant_id_run_date_idx" ON "billing_runs"("tenant_id", "run_date");
ALTER TABLE "billing_runs" ADD CONSTRAINT "billing_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "billing_run_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "billing_run_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "period_key" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "invoice_id" UUID,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "billing_run_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "billing_run_items_billing_run_id_subscription_id_period_key_key" ON "billing_run_items"("billing_run_id", "subscription_id", "period_key");
CREATE INDEX "billing_run_items_tenant_id_billing_run_id_idx" ON "billing_run_items"("tenant_id", "billing_run_id");
ALTER TABLE "billing_run_items" ADD CONSTRAINT "billing_run_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "billing_run_items" ADD CONSTRAINT "billing_run_items_billing_run_id_fkey" FOREIGN KEY ("billing_run_id") REFERENCES "billing_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "invoice_sequences" (
    "tenant_id" UUID NOT NULL,
    "doc_prefix" TEXT NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "next_value" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "invoice_sequences_pkey" PRIMARY KEY ("tenant_id", "doc_prefix", "fiscal_year")
);
ALTER TABLE "invoice_sequences" ADD CONSTRAINT "invoice_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "doc_type" "InvoiceDocType" NOT NULL DEFAULT 'INVOICE',
    "arising" "InvoiceArising" NOT NULL DEFAULT 'MANUAL',
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "subscriber_id" UUID NOT NULL,
    "subscription_id" UUID,
    "partner_id" UUID,
    "period_key" TEXT,
    "net_amount_minor" BIGINT NOT NULL,
    "tax_amount_minor" BIGINT NOT NULL DEFAULT 0,
    "total_amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "tax_mode" TEXT NOT NULL DEFAULT 'NONE',
    "tax_rate_snapshot" JSONB NOT NULL DEFAULT '[]',
    "due_date" DATE NOT NULL,
    "grace_ends_at" TIMESTAMPTZ(6),
    "issued_at" TIMESTAMPTZ(6),
    "posted_journal_id" UUID,
    "wholesale_journal_id" UUID,
    "wholesale_cost_minor" BIGINT NOT NULL DEFAULT 0,
    "credit_for_invoice_id" UUID,
    "written_off_at" TIMESTAMPTZ(6),
    "write_off_reason" TEXT,
    "written_off_by_user_id" UUID,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "invoices_tenant_id_invoice_number_key" ON "invoices"("tenant_id", "invoice_number");
CREATE UNIQUE INDEX "invoices_tenant_id_subscription_id_period_key_key" ON "invoices"("tenant_id", "subscription_id", "period_key");
CREATE INDEX "invoices_tenant_id_subscriber_id_status_idx" ON "invoices"("tenant_id", "subscriber_id", "status");
CREATE INDEX "invoices_tenant_id_partner_id_status_idx" ON "invoices"("tenant_id", "partner_id", "status");
CREATE INDEX "invoices_tenant_id_status_due_date_idx" ON "invoices"("tenant_id", "status", "due_date");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price_minor" BIGINT NOT NULL,
    "net_minor" BIGINT NOT NULL,
    "tax_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "tax_snapshot" JSONB NOT NULL DEFAULT '[]',
    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "invoice_lines_tenant_id_invoice_id_idx" ON "invoice_lines"("tenant_id", "invoice_id");
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "dunning_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "step_key" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'OUTBOX',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "dunning_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "dunning_events_tenant_id_invoice_id_step_key_key" ON "dunning_events"("tenant_id", "invoice_id", "step_key");
CREATE INDEX "dunning_events_tenant_id_idx" ON "dunning_events"("tenant_id");
ALTER TABLE "dunning_events" ADD CONSTRAINT "dunning_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "dunning_events" ADD CONSTRAINT "dunning_events_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Stage J
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "partner_id" UUID,
    "method" "PaymentMethod" NOT NULL DEFAULT 'CASH',
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "payer_name" TEXT,
    "collector_user_id" UUID,
    "reference" TEXT,
    "evidence_file_id" UUID,
    "status" "PaymentStatus" NOT NULL DEFAULT 'SUCCEEDED',
    "payment_date" DATE NOT NULL,
    "posted_journal_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payments_tenant_id_receipt_number_key" ON "payments"("tenant_id", "receipt_number");
CREATE UNIQUE INDEX "payments_tenant_id_idempotency_key_key" ON "payments"("tenant_id", "idempotency_key");
CREATE INDEX "payments_tenant_id_subscriber_id_idx" ON "payments"("tenant_id", "subscriber_id");
CREATE INDEX "payments_tenant_id_collector_user_id_idx" ON "payments"("tenant_id", "collector_user_id");
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "allocation_strategy" TEXT NOT NULL DEFAULT 'SPECIFIC',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "payment_allocations_tenant_id_invoice_id_idx" ON "payment_allocations"("tenant_id", "invoice_id");
CREATE INDEX "payment_allocations_tenant_id_payment_id_idx" ON "payment_allocations"("tenant_id", "payment_id");
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "customer_credit_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "source_type" TEXT NOT NULL,
    "source_id" TEXT,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customer_credit_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "customer_credit_lines_tenant_id_subscriber_id_idx" ON "customer_credit_lines"("tenant_id", "subscriber_id");
ALTER TABLE "customer_credit_lines" ADD CONSTRAINT "customer_credit_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payment_intents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" TEXT NOT NULL DEFAULT 'UNUSED_STUB',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_intents_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "payment_intents_tenant_id_idx" ON "payment_intents"("tenant_id");
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "staff_cash_custodies" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "collector_user_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "handed_over_minor" BIGINT NOT NULL DEFAULT 0,
    "discrepancy_minor" BIGINT NOT NULL DEFAULT 0,
    "discrepancy_reason" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "CashCustodyStatus" NOT NULL DEFAULT 'PENDING_HANDOVER',
    "confirmed_by_user_id" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "staff_cash_custodies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "staff_cash_custodies_payment_id_key" ON "staff_cash_custodies"("payment_id");
CREATE INDEX "staff_cash_custodies_tenant_id_status_collector_user_id_idx" ON "staff_cash_custodies"("tenant_id", "status", "collector_user_id");
ALTER TABLE "staff_cash_custodies" ADD CONSTRAINT "staff_cash_custodies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staff_cash_custodies" ADD CONSTRAINT "staff_cash_custodies_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "reconciliation_exceptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "check_type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'HIGH',
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "expected_minor" BIGINT NOT NULL,
    "actual_minor" BIGINT NOT NULL,
    "difference_minor" BIGINT NOT NULL,
    "status" "ReconciliationStatus" NOT NULL DEFAULT 'OPEN',
    "resolution_note" TEXT,
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reconciliation_exceptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reconciliation_exceptions_tenant_id_status_idx" ON "reconciliation_exceptions"("tenant_id", "status");
ALTER TABLE "reconciliation_exceptions" ADD CONSTRAINT "reconciliation_exceptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-Level Security & Least-Privilege Grants for isp_app
DO $$
DECLARE
  tbl TEXT;
  phase3_tables TEXT[] := ARRAY[
    'gl_accounts',
    'fiscal_periods',
    'journal_entries',
    'journal_lines',
    'tax_configs',
    'subscriptions',
    'renewal_notices',
    'billing_runs',
    'billing_run_items',
    'invoice_sequences',
    'invoices',
    'invoice_lines',
    'dunning_events',
    'payments',
    'payment_allocations',
    'customer_credit_lines',
    'payment_intents',
    'staff_cash_custodies',
    'reconciliation_exceptions'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase3_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id())',
      tbl
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "gl_accounts",
      "fiscal_periods",
      "journal_entries",
      "tax_configs",
      "subscriptions",
      "renewal_notices",
      "billing_runs",
      "billing_run_items",
      "invoice_sequences",
      "invoices",
      "invoice_lines",
      "dunning_events",
      "payments",
      "payment_allocations",
      "customer_credit_lines",
      "payment_intents",
      "staff_cash_custodies",
      "reconciliation_exceptions"
      TO isp_app;
    -- journal_lines: SELECT + INSERT only (append-only!)
    GRANT SELECT, INSERT ON "journal_lines" TO isp_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "journal_lines" FROM isp_app;
  END IF;
END
$$;
