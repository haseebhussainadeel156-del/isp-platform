# Phase 1 — Sub-Part Breakdown (Working Checklist)

**Companion to:** `PHASE_1_DEVELOPMENT_PLAN.md` (same exit gate, same Definition of Done)
**Effort unit:** 1 session = one focused 2–4 hour block. Target: ~35–45 sessions total.
**Status legend:** ✅ exists in repo · 🔨 scaffolded, needs completion · ⬜ not started
**Environment notes (binding):** No Docker anywhere · npm workspaces (not Nx) · PostgreSQL 18 native, dev on port 5433 · local filesystem storage · portable Redis in `.tools/`

---

## STAGE A — Groundwork (~8–10 sessions)

### A1. Workspace & CI baseline · ✅
- ✅ npm workspaces, tsconfig.base/build, .env templates, .gitignore, package scripts
- ✅ Lint/format (`eslint.config.mjs` + `.prettierrc.json`, single config at root) — hooked into `npm run typecheck`
- ✅ GitHub Actions CI (`.github/workflows/ci.yml`): install → format → lint → typecheck → 2× migrate → 2× seed → unit + RLS tests → build (Postgres+Redis services in CI only; local dev stays Docker-free)
- ✅ `README.md`: concise Linux-first "clone → setup → run → test" guide
- **Done when:** fresh clone + `npm ci` + `npm test` passes with zero manual fixes; CI green on push.

### A2. Database schema, migrations & RLS · ✅ (verify on Linux DB)
- ✅ `packages/database/prisma/schema.prisma` with core tables
- ✅ Initial migration (`packages/database/prisma/migrations/20261227000000_init/migration.sql`) adds `app_tenant_id()`, RLS policies on all 10 tenant-scoped tables, append-only `audit_events` triggers, and least-privilege `isp_app` grants
- ✅ RLS context helper: `withTenantContext()` in `packages/database/src/rls.ts` (`set_config('app.tenant_id', ..., true)` per transaction), reused by `DatabaseService.withTenant()`
- ✅ Migration + RLS verification test (`packages/database/test/migration-rls.test.ts`): run via `npm run test:db` (`RUN_DB_TESTS=true`) on Linux PostgreSQL / CI
- **Done when:** `db:migrate` runs clean twice (idempotent); a query as `isp_app` without tenant context returns **zero rows** on every scoped table (automated test).

### A3. Domain & config packages · ✅
- ✅ `packages/domain` (`money.ts`, `dates.ts`), `packages/config` (`env.ts`, `settings.ts`)
- ✅ Money helpers: bigint minor units, `divRoundHalfUp` / `prorateFixed30`, currency-aware step rules (C-18: exact vs multiple-of-step), floor check, `computeIspKeepAmount`
- ✅ `anchorDay` helpers: `nextRollingAnchorDate` (month-end cap + snap-back), `customDaysExpiry` (+1..365 days), `latePaymentReanchor` (C-18 / WS-CAL-001/002/006)
- ✅ Settings schema: typed, validated, tenant & branch scoped (`TENANT_SETTING_SCHEMAS`, `BRANCH_SETTING_SCHEMAS`, `validateScopedSettingValue`)
- **Done when:** unit tests cover money rounding (13-day case, both currency types) and anchor snap-back (Jan 31 → Feb 28 → Mar 31) — these become the golden vectors.

### A4. Seed, bootstrap & dev-setup scripts · ✅
- ✅ `packages/database/src/seed.ts` + `seed-core.ts`, `scripts/bootstrap-owner.ts`, `scripts/init-role.sql`
- ✅ `scripts/dev-setup.sh` (Linux-first, no Docker): creates `isp_app` role + DBs if missing → `npm ci` → migrate → seed → prints login
- ✅ `scripts/redis-start.sh` (native `redis-server`, no Docker) & `scripts/verify-linux.sh` (full Stage A check)
- ✅ Seed = idempotent (safe to re-run); dev owner only when `NODE_ENV=development|test` (no demo data)
- **Done when:** one command from clean machine → running dev env with `dev@local.dev` login; re-running changes nothing.

---

## STAGE B — Identity & Access (~10–12 sessions)

### B1. Auth engine · ✅ (verify DB suite on Linux)
- ✅ Argon2id password, TOTP MFA, tokens, cookies, login rate limiter (IP + email), auth guard
- ✅ Session store + list/revoke active sessions (`GET /v1/auth/sessions`, `POST /v1/auth/sessions/:id/revoke`, `POST /v1/auth/sessions/revoke-others`)
- ✅ Recovery codes: SHA-256 hashed at rest (`mfa_recovery_codes`), single-use atomic consumption, regenerate with password step-up + outbox event
- ✅ Password reset: short-lived single-use hashed token (`password_reset_tokens`), anti-enumeration generic responses, revokes all active sessions on confirm
- ✅ Tests: unit (`packages/auth/test/auth.test.ts`) + full API lifecycle (`apps/api/test/stage-b.test.ts`, gated behind `RUN_DB_TESTS=true`)
- **Done when:** full auth lifecycle passes tests incl. brute-force lockout and recovery-code replay denial.

### B2. RBAC engine (C-21) · ✅ (verify DB suite on Linux)
- ✅ Permission registry, 9 role templates, delegation logic, rbac tests, rbac API
- ✅ Effective-set materialization: `granted ∩ parent_effective`, stored at login in JWT claims
- ✅ Guard re-checks DB on every request for **denial** (loss = instant `403 FORBIDDEN`); gain = `403 PERMISSION_RELOGIN_REQUIRED` (C-21)
- ✅ `"rbac.relogin_required"` outbox event + plain-language notice emitted on any grant expansion
- ✅ Ceiling-aware permission & template API (`assignable`, `reason`, `assignablePermissions`, `clampedPermissions`)
- **Done when:** test proves: grant → old JWT denied-new-perm → relogin → allowed; revoke → allowed→denied without relogin; child can never exceed parent.

### B3. Tenancy resolution & platform scope · ✅ (verify DB suite on Linux)
- ✅ Platform controller + tenant.service, branches controller/service
- ✅ Tenant resolver in `AuthGuard`: session → active membership → active tenant (never trusts client header)
- ✅ Platform Owner special case: `tenant_id NULL`, audited context switch (`POST /v1/platform/switch-tenant` & `/exit-tenant`)
- ✅ Tenant create → initial branch → ISP Owner invite (one transaction)
- ✅ Cross-tenant deny tests (`apps/api/test/stage-b.test.ts`: 26 forged attempts across read/list/write/header-spoof/JWT-forge)
- **Done when:** automated suite: 25+ forged cross-tenant attempts → all 403/empty; ISP create→branch→owner-invite flow works end-to-end via API.

### B4. Staff & invitations · ✅ (verify DB suite on Linux)
- ✅ Staff controller/service
- ✅ Invitation: short-lived token (TTL from env), resend-invite rotation, contact verification + password + `mfaRequired` flag, membership activates only after verification (§9.4)
- ✅ Offboarding: disable access → revoke sessions/invitations → optional cycle-safe descendant reassignment (`reassignToMembershipId`) → keep user record
- ✅ Staff-of-reseller creation (any parent membership creates child staff, branch scope & ceiling inherited)
- **Done when:** invite → verify → login as staff → sees only granted scope; offboard → staff locked out instantly, history intact.

---

## STAGE C — Platform Machinery (~8–10 sessions)

### C1. Audit core · ✅ (verify DB suite on Linux)
- ✅ `packages/audit`, audit controller
- ✅ Transactional audit write (same DB tx as mutation for money/security/tenancy events)
- ✅ Redaction rules + field-level policy (`SENSITIVE_KEY` expanded; tested with fake secrets in `packages/audit/test/audit.test.ts`)
- ✅ Correlation IDs threaded: request → job → audit event
- ✅ Append-only: app role has INSERT-only privilege on audit table + trigger rejecting UPDATE/DELETE/TRUNCATE
- ✅ Scoped audit query API (`action`, `outcome`, `correlationId` filters) + tests
- **Done when:** test: mutation with audit-write failure → mutation fails; secrets in fixtures never appear in stored events; UPDATE/DELETE on audit rows denied at DB level.

### C2. Outbox, relay, worker, scheduler · ✅ (verify DB suite on Linux)
- ✅ `packages/queue` (outbox, relay, process-event), runnable `apps/worker/src/main.ts` & `apps/scheduler/src/main.ts`
- ✅ Queue separation by workload (`outbox-events`, `notifications`, `dead-letter`); bounded concurrency per tenant (`TenantConcurrencyLimiter`); retry w/ jitter (`computeRetryDelayWithJitter`); dead-letter forwarding
- ✅ Idempotency keys enforced in consumer (`inbox_deduplication`; unit-tested duplicate delivery = single effect)
- ✅ Scheduler: distributed lock (`pg_try_advisory_lock`), missed-run catch-up via dedupe key, DST-safe `localDateKey` tested (`packages/queue/test/queue.test.ts`)
- **Done when:** chaos test: kill worker mid-job → restart → job completes exactly once; scheduler crash → next tick catches up without duplicates.

### C3. API conventions & OpenAPI · ✅
- ✅ Error envelope, cursor pagination, request-id middleware, Zod validation, OpenAPI export (`openapi.json`)
- ✅ Standardized API client wrapper (`packages/api-client`) with typed envelopes & `ApiClientError`
- ✅ Generated `packages/api-client/src/generated.ts` (40 operations) via `npm run api-client:generate`
- ✅ Contract test (`packages/api-client/test/client.test.ts`); OpenAPI/client regen check added to CI & `scripts/verify-linux.sh`
- **Done when:** `npm run openapi` → `packages/api-client` regenerated; every route returns the standard envelope.

### C4. Files & storage · ✅ (verify DB suite on Linux)
- ✅ Local storage driver, files controller/service
- ✅ Upload validation: MIME **and** extension allow-list, size cap, checksum; quarantine path support (`quarantine/<tenantId>/<uuid>`)
- ✅ Downloads: fresh authorization per request, only `READY` served, access-logged, denied downloads audited (`file.download_denied`), non-guessable UUID keys
- ✅ S3-compatible adapter interface (`S3CompatibleStorageDriver`, `createStorageDriver` swap via env) + tests (`packages/storage/test/storage.test.ts`)
- **Done when:** upload→download cycle with permission checks; unauthorized download denied + audited.

### C5. Settings & feature flags · ✅ (verify DB suite on Linux)
- ✅ Typed settings API: tenant + branch scopes (`GET/PUT /v1/settings/branch/:branchId`), validation, audit on change
- ✅ Secret values rejected (`SECRET_VALUE_FORBIDDEN`); only `env:` / `vault:` / `kms:` references stored under `secret_ref.*`
- ✅ Feature-entitlement stub (`GET /v1/settings/entitlements`, `PUT /v1/settings/entitlements/:module`) — vendor billing deferred (C-03)
- **Done when:** settings change is audited, validated, and instantly effective; secret read attempt returns reference, not value.

---

## STAGE D — Surface & Proof (~10–13 sessions)

### D1. Frontend shell & design system · ✅
- ✅ Next.js 15 App Router app in `apps/web` (production build green: 13/13 routes)
- ✅ Login page (with TOTP/recovery code & tenant slug) + accept-invite page → app shell: sidebar nav, ISP/branch context badge, switched-tenant exit banner, relogin-required banner
- ✅ React Query + `@isp/api-client` wired to auth cookie + CSRF flow
- ✅ Core components (`packages/ui`): `Button`, `Input`, `Select`, `Table`, `Modal`, `ToastProvider`/`useToast`, `Badge`, `Card`, `Tabs`, `EmptyState`, `ErrorState`, `LoadingState`, plus responsive accessible CSS
- ✅ Platform Owner console: create ISP, list tenants, audited switch into tenant, platform audit, system health
- ✅ Admin screens: branches, staff list + invite dialog (template or ceiling-aware custom picker), roles (template cards + ceiling-aware catalog), settings (tenant, entitlements, secret refs), audit viewer (action/outcome/correlationId filters)
- ✅ i18n scaffold: all UI strings externalized in `apps/web/src/lib/i18n.ts` (English only, D-005 default)
- **Done when:** you can click through: login → create ISP → create branch → invite staff → login as staff → see scoped data → change a setting → see it audited.

### D2. Backup & restore drill · ✅ (execute drill on Linux DB)
- ✅ `scripts/backup.sh`: `pg_dump` custom format, timestamped, SHA-256 manifest, retention cleanup, `--CHECK_AGE_HOURS` health check
- ✅ `scripts/restore-drill.sh`: restore into `isp_restore_check` DB → row-count + RLS status verification across all 10 tenant-scoped tables + elapsed timing
- ✅ Nightly Linux systemd templates (`infra/systemd/isp-backup.service` + `isp-backup.timer`)
- **Done when:** drill runs green: destroy-and-restore reproduces 100% row counts in < agreed time.

### D3. Hardening, cross-tenant suite & gate review · ✅ (run Linux gate review)
- ✅ Cross-tenant suite: **52 automated attempts** in `apps/api/test/stage-b.test.ts` (read/list/write/disable/invite/branch-settings/entitlements/forged headers/forged JWT/token abuse)
- ✅ Load check script: `scripts/load-check.mjs` (100 concurrent dashboard + health requests, asserts 0 errors & p95 < 500 ms)
- ✅ Dependency audit & secret hygiene checked (see gate review)
- ✅ ADRs written: [ADR-001](./adr/ADR-001-modular-monolith.md), [ADR-002](./adr/ADR-002-tenancy-and-rls.md), [ADR-003](./adr/ADR-003-auth-session-mfa-rbac.md)
- ✅ Gate review checklist ready: [PHASE_1_GATE_REVIEW.md](./PHASE_1_GATE_REVIEW.md)
- **Done when:** the Phase 1 exit gate from the master plan passes: *"Cross-tenant tests pass; admin can create an isolated ISP and scoped staff; audited login/RBAC works; background jobs survive retry/restart; backup restoration is demonstrated."*

---

## Recommended Order & Checkpoints

```text
A4 → A2 → A3 → A1(CI last in stage)     ← groundwork runnable end-to-end
B1 → B2 → B3 → B4                        ← you can log in and be scoped (demo point 1)
C1 → C2 → C3 → C4 → C5                   ← machinery, invisible but tested
D1 (in parallel with C3+) → D2 → D3      ← visible product + proof
```

**Checkpoint demos for you:** after Stage B (login + scoping demo), after Stage C (jobs survive restart demo), after Stage D1 (full click-through demo), then the formal Gate Review.

## Totals

| Stage | Sessions | Cumulative |
|---|---|---|
| A — Groundwork | 8–10 | ~2 wks |
| B — Identity & Access | 10–12 | ~4.5 wks |
| C — Platform Machinery | 8–10 | ~6.5 wks |
| D — Surface & Proof | 10–13 | ~8 wks |

*(Fits the 5–7 week Phase 1 estimate if some Stage D work overlaps Stage C.)*
