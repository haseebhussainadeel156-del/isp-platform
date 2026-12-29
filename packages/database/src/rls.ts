import type { Prisma, PrismaClient } from '@prisma/client';

/** Global tables that intentionally do not have a tenant_id column or RLS policy. */
export const GLOBAL_TABLES = [
  'users',
  'permissions',
  'role_templates',
  'role_template_permissions',
  'inbox_deduplication',
  'mfa_recovery_codes',
  'password_reset_tokens',
] as const;

/**
 * Every tenant-scoped table protected by PostgreSQL Row-Level Security.
 * Keep in sync with `packages/database/prisma/migrations/*` and `schema.prisma`.
 */
export const TENANT_SCOPED_TABLES = [
  'tenants',
  'branches',
  'user_memberships',
  'membership_permissions',
  'invitations',
  'sessions',
  'settings',
  'audit_events',
  'outbox_events',
  'file_objects',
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
  'customer_price_agreements',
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
  'export_jobs',
  'partners',
  'partner_wallets',
  'wallet_journal_lines',
  'saved_views',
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
  'reconciliation_exceptions',
] as const;

export type TenantScopedTable = (typeof TENANT_SCOPED_TABLES)[number];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: string, label = 'tenantId'): void {
  if (!UUID_REGEX.test(value)) {
    throw new Error(`Invalid UUID for ${label}: ${value}`);
  }
}

/**
 * Runs `fn` inside a transaction with transaction-local `app.tenant_id` set
 * (`set_config(..., true)` / `SET LOCAL`). Pooled connections never carry a
 * tenant ID across requests.
 */
export function withTenantContext<T>(
  appClient: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  assertUuid(tenantId, 'tenantId');
  return appClient.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}
