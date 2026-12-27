# Phase 1 — Gate Review Checklist

**Phase exit gate (Master Plan §33):**
> *"Cross-tenant tests pass; admin can create an isolated ISP and scoped staff; audited login/RBAC works; background jobs survive retry/restart; backup restoration is demonstrated."*

## 1. Automated Evidence (Run on Linux)

```bash
# Prerequisites on clean Linux host (no Docker):
sudo apt install -y postgresql redis-server

bash scripts/dev-setup.sh
bash scripts/redis-start.sh
bash scripts/verify-linux.sh --no-install
```

Covers:
- Prettier format check, ESLint, `tsc -b` project-reference build
- Idempotent migrations (2×) & idempotent seed (2×)
- All unit test suites (`domain`, `config`, `rbac`, `auth`, `audit`, `queue`, `storage`, `api-client`)
- Real PostgreSQL suites (`RUN_DB_TESTS=true`):
  - `packages/database/test/migration-rls.test.ts` (RLS returns 0 rows without tenant context, tenant A/B isolation, append-only audit denial, secret table denial)
  - `apps/api/test/stage-b.test.ts` (B1 auth/MFA/recovery/reset, B2 C-21 gain/loss/ceiling, B3 PO switch/exit + **50+ forged cross-tenant attempts**, B4 invite/resend/sub-staff/offboard)
  - `apps/api/test/stage-c.test.ts` (C2 scheduler lock/dedupe, C4 file extension + download-denied audit, C1/C5 secret refs, branch settings, entitlements, correlation-filtered audit)
- OpenAPI export (`openapi.json`) + generated `@isp/api-client` (`40` operations)

## 2. Backup & Restore Drill Evidence (Linux)

```bash
ADMIN_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/isp_dev" bash scripts/backup.sh
ADMIN_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/isp_dev" bash scripts/restore-drill.sh
CHECK_AGE_HOURS=26 bash scripts/backup.sh
```

Nightly scheduling templates: `infra/systemd/isp-backup.service` and `infra/systemd/isp-backup.timer`.

## 3. Load Check Evidence

```bash
npm run dev:api   # in terminal 1
API_URL=http://127.0.0.1:3001/v1 LOAD_EMAIL=dev@local.dev LOAD_PASSWORD=devpassword123 node scripts/load-check.mjs
```

Pass criteria: 0 errors, p95 < 500 ms at 100 concurrent requests.

## 4. Architecture Decision Records

- [ADR-001 — Modular Monolith (No Docker)](./adr/ADR-001-modular-monolith.md)
- [ADR-002 — Multi-Tenancy & PostgreSQL RLS](./adr/ADR-002-tenancy-and-rls.md)
- [ADR-003 — Auth, Sessions, MFA & Parent-Bounded RBAC (C-21)](./adr/ADR-003-auth-session-mfa-rbac.md)

## 5. Live Click-Through Demo Script (5 min)

1. Start API (`npm run dev:api`), worker (`npm run dev:worker`), scheduler (`npm run dev:scheduler`), web (`npm run dev:web`).
2. Sign in at `http://localhost:3000/login` as `dev@local.dev`.
3. Open **Platform** → **Create ISP** → set Owner Email + Password directly (no SMTP needed).
4. Log in as that ISP Owner (or click **Enter workspace** with an audited reason) → create a second **Branch**.
5. Open **Staff** → **Add staff** with password + ceiling-aware custom picker (confirm non-owned perms are greyed out).
6. Open **Settings** → change currency / toggle module entitlement / store a secret reference (`env:SMTP_PASSWORD`).
7. Open **Audit Log** → verify every mutation and denied attempt appears with correlation ID.

## 6. Verdict

- [ ] All automated Linux tests green (`scripts/verify-linux.sh`)
- [ ] Backup & restore drill green (`scripts/restore-drill.sh`)
- [ ] Load check green (`scripts/load-check.mjs`)
- [ ] Product Owner approval → start **Phase 2 (CRM & Service Catalog)**
