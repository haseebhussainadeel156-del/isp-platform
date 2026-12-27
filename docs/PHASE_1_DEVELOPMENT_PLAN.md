# Phase 1 Development Plan — Foundation & Identity
**"Build the safe, multi-tenant house before putting furniture in it"**

> **Working breakdown:** `PHASE_1_SUBTASKS.md` divides this phase into 16 checkable sub-parts (A1–D3) with statuses, acceptance criteria, and session estimates. Use that file for day-to-day tracking; this document stays the phase-level reference.

**Target:** 5–7 weeks (solo, ~30 hrs/week)  
**Prerequisites:** Planning phase approved (you're here), native PostgreSQL 18 + Node 20 installed locally (no Docker — C-22), GitHub repo created  
**Exit Gate:** Cross-tenant isolation proven, backup/restore demonstrated, admin can create an isolated ISP with scoped staff

---

## 1. What This Phase Delivers (Non-Technical Summary)

At the end of Phase 1, you will have a **working, secure skeleton** of the platform:

- **Multi-tenant dashboard** — you log in as "Platform Owner" and create ISP #1, ISP #2, each completely isolated
- **Role-based access** — ISP Owner sees everything in their ISP; Branch Manager sees only their branch; Cashier sees only payments; Support sees only tickets
- **Audit trail that can't be tampered with** — every login, every change, every "access denied" is recorded permanently
- **Background job engine** — tasks like "generate tonight's invoices" run reliably in the background, survive restarts, and never run twice
- **Disaster recovery proven** — you can delete the database, restore from backup, and everything comes back
- **Clean API foundation** — every endpoint follows the same rules, returns the same error format, and is documented automatically

No billing, no RADIUS, no customer portals yet — just the **unshakeable foundation** everything else sits on.

---

## 2. Technical Deliverables (For the Developer)

| Area | What Gets Built | Key Files/Modules |
|---|---|---|
| **Monorepo & CI** | Nx/Turborepo workspace; `apps/api`, `apps/web`, `apps/worker`, `apps/scheduler`, `packages/*`; GitHub Actions: lint, typecheck, test, build, migration test | `package.json`, `nx.json`, `.github/workflows/ci.yml` |
| **Database** | PostgreSQL 16 + Prisma ORM; migrations from day 1; RLS policies on every tenant-scoped table | `packages/database/prisma/schema.prisma`, `packages/database/migrations/` |
| **Auth & Sessions** | Argon2id password hash; HTTP-only secure cookies + CSRF; TOTP MFA; short-lived JWT for API clients; session store in Redis | `packages/auth/`, `apps/api/src/auth/` |
| **Tenancy & RBAC** | `tenant_id` + `branch_id` on every table; middleware resolves active tenant from session; permission checks at API + worker entry points; role templates (Owner, BranchMgr, Finance, Cashier, Sales, NetAdmin, Support, Auditor) | `packages/tenancy/`, `packages/rbac/`, `apps/api/src/middleware/tenant.resolver.ts` |
| **Audit Core** | Transactional audit events for auth, tenancy, RBAC, settings; append-only table; redaction rules (no secrets); correlation IDs | `packages/audit/`, `apps/api/src/audit/` |
| **Outbox & Workers** | `outbox_events` table; relay publishes to BullMQ/Redis queues; workers consume with idempotency keys; scheduler uses pg_advisory_lock for cron | `packages/queue/`, `apps/worker/`, `apps/scheduler/` |
| **Settings & Feature Flags** | Typed, validated, scoped (tenant/branch), audited; secret references separate from values | `packages/config/`, `apps/api/src/settings/` |
| **File Storage** | Local filesystem driver (dev, no Docker); S3-compatible adapter contract for prod; access logged | `packages/storage/` |
| **API Conventions** | OpenAPI 3.1 generated from NestJS decorators; Zod DTOs; cursor pagination; consistent error envelope; rate limiting | `apps/api/src/main.ts`, `apps/api/src/common/` |
| **Frontend Shell** | Next.js 14 App Router; design-system primitives (Button, Table, Form, Modal, Toast, Avatar, Badge, Tabs, Sidebar, ContextSwitcher); React Query + generated API client; i18n scaffolding | `apps/web/`, `packages/ui/` |
| **Backup/Restore** | `pg_dump` + WAL archiving script; automated daily; restore drill script that restores into an isolated Postgres database and verifies row counts + ledger balance | `scripts/backup.ps1` (dev), `scripts/backup.sh` + `scripts/restore-drill.sh` (Linux) |

---

## 3. Week-by-Week Breakdown

| Week | Focus | Concrete Outcomes |
|---|---|---|
| **1** | Repo, CI, DB, Auth | `nx create` → `packages/database` with Prisma → `users`, `tenants`, `branches`, `roles`, `permissions` tables + RLS → `npm run migrate` works → GitHub Actions green |
| **2** | Tenancy Middleware + RBAC | Request → tenant resolver → permission guard → 403 if wrong scope → role templates seed → Owner creates Branch → invites Staff → Staff logs in, sees only their branch |
| **3** | Audit + Outbox + Workers | Every write in Weeks 1–2 emits audit event → `outbox_events` table → relay → worker consumes → idempotency key prevents double work → scheduler enqueues a dummy daily job |
| **4** | API Conventions + OpenAPI | All endpoints return `{ data, meta }` or `{ error: { code, message, fields } }`; cursor pagination; rate limit headers; `npm run openapi` generates `openapi.json` + TS client |
| **5** | Frontend Shell + Design System | Next.js app loads; login page → dashboard with context switcher (ISP/Branch); Table component with server-side pagination; Form component with Zod + React Hook Form; Toast + Modal |
| **6** | Settings, Files, Backup Drill | Tenant settings page (name, timezone, currency); file upload → local storage driver → authorized download; **restore drill**: run `scripts/restore-drill.sh` → verify 100% row counts + ledger balance = 0 |
| **7** | Hardening & Gate Review | Cross-tenant test suite (automated): 50+ attempts to read/write across tenants → all blocked; load test: 100 concurrent logins → no errors; docs: ADR-001, ADR-002, ADR-003 written; **Phase 1 Gate Review** with you |

---

## 4. Definition of Done (Checklist)

A feature in Phase 1 is **done** only when:

- [ ] Unit tests pass (Vitest)
- [ ] Integration test passes (real Postgres + Redis in CI)
- [ ] Cross-tenant test passes (automated suite)
- [ ] Audit event exists for every state change
- [ ] OpenAPI spec updated
- [ ] Migration is backward-compatible (expand-only)
- [ ] Design-system component has all states (default, hover, focus, disabled, loading, error, readonly)
- [ ] Accessibility: keyboard navigable, semantic HTML, contrast checked
- [ ] You (the Product Owner) can click through it and say "this works"

---

## 5. Risks & Mitigations (Plain Language)

| Risk | What We Do |
|---|---|
| "RLS policies are tricky and might leak data" | Every table gets a test: `SELECT * FROM table WHERE tenant_id = 'other'` → must return 0 rows. Automated in CI. |
| "Background jobs lose work on crash" | Outbox pattern: DB commit = job queued. Worker crashes → job stays in queue → retries with same idempotency key → no duplicate work. |
| "Solo dev burns out on boilerplate" | Week 1–2 are the heaviest. After that, every week ships visible UI. Design system is copied from a small curated set (Radix + Tailwind), not built from zero. |
| "Migrations break production later" | Every migration runs in CI against a copy of production-like data. Expand-only (add columns/tables, never drop/rename in same release). |

---

## 6. What You (Product Owner) Need to Provide

| Item | When | Why |
|---|---|---|
| **Final product name** (D-001) | Week 1 | Branding, domain, email sender |
| **Default language** (D-005) | Week 1 | i18n scaffolding |
| **Confirm currency list** (D-004) | Week 3 | Settings page validation |
| **Timezone for your demo tenant** | Week 2 | Scheduler test |
| **Review role templates** | Week 2 | Do the 8 templates match your mental model? |
| **Approve design-system colors/typography** | Week 5 | One-time visual sign-off |

---

## 7. Gate Review — How We Decide "Phase 1 Complete"

We run a **30-minute session** (you + me):

1. **Automated test report** — cross-tenant, ledger invariants, backup restore (green/red)
2. **Live demo** — you create ISP → branch → staff → invite → login as staff → verify scope
3. **ADR review** — 3 decisions documented, no open questions
4. **Your verdict** — "Approved" or "Fix these 3 things first"

If approved → **Phase 2 starts Monday**. If not → fix list becomes Week 7.5 (max 1 week).

---

## 8. Quick Reference: Folder Structure (What Gets Created)

```
isp-crm-platform/
├── apps/
│   ├── api/           # NestJS HTTP + WS
│   ├── web/           # Next.js dashboard
│   ├── worker/        # Background consumers
│   └── scheduler/     # Cron enqueuer
├── packages/
│   ├── database/      # Prisma schema + migrations
│   ├── auth/          # Password, MFA, sessions, tokens
│   ├── tenancy/       # Tenant/branch resolution, RLS
│   ├── rbac/          # Roles, permissions, scopes
│   ├── audit/         # Audit events, redaction
│   ├── queue/         # Outbox, BullMQ, idempotency
│   ├── config/        # Settings, feature flags, secrets
│   ├── storage/       # Local filesystem driver, S3 adapter contract
│   ├── ui/            # Design system (Button, Table, Form…)
│   ├── testing/       # Factories, fixtures, contract helpers
│   └── domain/        # Pure TS types, money, date helpers
├── infra/
│   ├── systemd/       # Native Linux service units (prod; no Docker)
│   └── radius/        # FreeRADIUS config (empty in Phase 1)
└── scripts/
    └── restore-drill.sh
```

---

## 9. Your Next Action

**Say "Start Phase 1"** and I'll generate:
1. The exact `package.json` + `nx.json` + `tsconfig.base.json`
2. Prisma schema with the 10 core tables + RLS
3. GitHub Actions CI workflow (Linux runners)
4. No-Docker dev setup: native PostgreSQL/Redis + local storage + console mail driver
5. Week 1 task breakdown with acceptance criteria per task

Then you run `npm install`, `npm run db:migrate`, `npm run db:seed`, and Week 1 begins.

---

*This plan is written so both of us — the builder and the owner — can read it, agree on it, and track progress without translation.*