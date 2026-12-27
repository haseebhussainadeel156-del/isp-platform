# ADR-002: Multi-Tenancy and PostgreSQL Row-Level Security (RLS)

**Status:** Accepted (Phase 1)  
**Date:** 2026-12-27

## Context
Multiple independent ISPs share the same database in SaaS mode. Relying solely on application `WHERE tenant_id = ?` clauses creates a single-mistake data-breach risk.

## Decision
1. Every tenant-scoped table carries a `tenant_id` UUID (and `branch_id` where branch-scoped) with PostgreSQL **Row-Level Security enabled** using `app_tenant_id() = NULLIF(current_setting('app.tenant_id', true), '')::uuid`.
2. Two database pools are strictly separated:
   - `DATABASE_URL` (`isp_app` — `NOSUPERUSER`, `NOBYPASSRLS`) for all tenant API requests via `withTenantContext(app, tenantId, fn)` using transaction-local `set_config('app.tenant_id', ..., true)`.
   - `ADMIN_DATABASE_URL` (schema owner) solely for migrations, auth bootstrap, platform operations, RBAC chain lookup, and background workers.
3. Queries executed as `isp_app` without `app.tenant_id` return **zero rows** on every tenant-scoped table.
4. `audit_events` is append-only at **both** privilege level (`INSERT, SELECT` only for `isp_app`) and trigger level (`UPDATE`/`DELETE`/`TRUNCATE` rejected for every role).
5. Secret tables (`mfa_recovery_codes`, `password_reset_tokens`) have all privileges revoked from `isp_app`.

## Consequences
- **Positive:** Defense in depth — a missing `WHERE` clause or spoofed `X-Tenant-Id` header cannot leak foreign tenant data.
- **Trade-off:** Every new tenant-scoped table added in Phases 2–7 MUST register in `TENANT_SCOPED_TABLES`, include an RLS policy in its migration, and pass `migration-rls.test.ts`.
