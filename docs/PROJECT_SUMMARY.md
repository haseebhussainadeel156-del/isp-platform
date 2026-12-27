# PROJECT SUMMARY — ISP Operations Platform
**Complete record of every decision and plan from our discussions**
**Date compiled:** 2026-12-25 · **Planning status:** Complete, pending final gate approval

---

## 1. What We Are Building

A **complete clone of Zal Pro and Zal Ultra** (both are ISP CRMs by Onezeroart LLC) — built as **one unified, original platform** (clean-room: no copied code, assets, or branding; public docs used only as a capability baseline). You are a **solo developer** building it to run as **your own cloud SaaS** and to sell as **self-hosted** to ISPs.

**Zal Pro baseline:** 15 modules / 65+ features — subscriber mgmt, RADIUS/MikroTik, resellers, billing, vouchers, monitoring.
**Zal Ultra baseline:** 20 modules / 100+ features — multi-ISP/branch, FTTH OLT/ONU, 400+ permissions, wholesale economics, OLT multi-vendor.

**Product strategy:** one modular platform (editions = module entitlements, not separate codebases). First release = financial core; networking added second; multi-vendor routers by adapter contract.

## 2. SDLC Process We Are Following

Phase-gate model. Each phase: **discuss in detail → stress-test (adversarial review) → your explicit approval → next phase.** Planning phase must fully close before development starts.

## 3. Planning Artifacts (all in `docs/`)

| File | Purpose |
|---|---|
| `MASTER_IMPLEMENTATION_PLAN.md` | v0.3.0 — full product/engineering/delivery spec (2,690 lines) |
| `DECISIONS_REGISTER.md` | All confirmed decisions C-01…C-21 + open items |
| `ADDENDUM_A_WHOLESALE_TRUST_ARREARS.md` | Corrected wholesale/wallet/trust/tax/RBAC spec (WS- IDs) |
| `LAUNCH_SCOPE_AND_SOLO_DELIVERY_PLAN.md` | Launch scope lock, solo strategy, milestone baseline |
| `PLANNING_STRESS_TEST_REPORT.md` | Adversarial review — all 6 blockers closed |
| `PLAN_COMPARISON_CRM_V3.md` | Comparison vs supplied plan v3.1 (F: drive, used as requirements source) |
| `PHASE_1_DEVELOPMENT_PLAN.md` | Week-by-week Phase 1 build plan |

## 4. All Confirmed Decisions (C-01…C-21)

| ID | Decision |
|---|---|
| C-01 | Financial spec covers vendor commercial model AND ISP operational model |
| C-02 | Cloud SaaS + self-hosted from one codebase |
| C-03 | Vendor packaging incremental: entitlements → measurement → automated billing |
| C-04 | Wholesale AND commission partner models, selectable per agreement |
| C-05 | TypeScript/NestJS business backend; Rust only where clearly beneficial |
| C-06 | Comprehensive tamper-resistant audit logging, all actors |
| C-07 | **Jurisdiction-agnostic core** — no country hard-coded; per-tenant tax/currency/language |
| C-08 | **Cash + manual bank entry only at launch**; payment gateways deferred |
| C-09 | **MikroTik + OLT lab hardware available** — FTTH stays in scope |
| C-10 | **Migrate from existing Zal Pro** instance |
| C-11 | **Rust deferred** — TypeScript-only at launch; revisit on Phase 4 benchmarks |
| C-12 | Scale targets: **5,000–20,000 subscribers**; benchmarks sized to this |
| C-13 | Traceability from **public docs** (no stakeholder screenshots) |
| C-14 | **Solo developer + AI-assisted engineering** |
| C-15 | **Cash-basis revenue**: income counts when customer cash received; invoice PAID on receipt; profit = collected − expenses; trust sales = "awaiting collection" |
| C-16 | **Vendor billing separate + implemented in-platform**: separate vendor ledger world; ISP money can NEVER pay platform fee |
| C-17 | **Corrections**: fix-first for wrong package; full reversal ≤24h; upstream margins PENDING 2h; IOU clawback after; admin write-off last resort |
| C-18 | **Any-days custom activation** (1–365 days): `monthly × days ÷ 30`; reseller wallet ALWAYS exact to minor unit; customer price exact in $/€/£, suggested-round in PKR/INR/BDT (never below reseller cost); ISP keep = remainder so books always balance |
| C-19 | **Three-layer retail pricing**: package standard retail → reseller-level retail (set on assignment, alongside wholesale) → customer-level override. Floor at every layer = reseller's negotiated wholesale. Upstream margins unaffected by retail variation |
| C-20 | **Tax engine per-tenant, blank default**: components (rate, inclusive/exclusive, priority, rounding, applicability); compound vs non-compound via priority toggle; tax frozen at invoice creation; notices carry zero tax; tax = ISP liability |
| C-21 | **Parent-bounded RBAC + explicit relogin**: effective = granted ∩ parent_effective; templates OR custom grants (clamped); loss = instant; gain = relogin required for parent AND children; Platform Owner has no parent |

## 5. The Financial Model (Plain Language)

**Wallets = piggy banks.** Resellers fund them with real cash (1:1). Moving money between piggy banks never creates money. Total liabilities always equal cash held.

**Selling internet:** seller's piggy bank pays his negotiated wholesale; upstream tiers automatically receive their margin (child rate − own rate); ISP keeps the rest. Margin credits sit **pending 2 hours** before spendable.

**Customer pays → invoice flips PAID → income counted → profit = collected − costs.** Piggy banks don't move on collection (wholesale already settled).

**Trust activation:** reseller turns service on without customer payment — wallet pays wholesale NOW, invoice becomes arrears, all risk is the reseller's. Reminder notices (Day −7) never create debt; unused ones void at month-end.

**Pricing ladder:** any day count (exact wallet math); retail price per customer (never below seller's cost); tax per tenant config (compound optional).

**Your fee:** separate vendor ledger world inside the same platform; you bill ISPs externally at launch; automated later.

## 6. Technology Stack (Final — No Docker)

| Layer | Choice |
|---|---|
| Frontend | Next.js 14 (App Router), React 18, TypeScript, Tailwind + Radix (original design system) |
| Backend | NestJS 10+ modular monolith (API + WebSocket), Node 20 LTS |
| Workers | Separate NestJS entry points (worker, scheduler) — BullMQ on Redis |
| Database | PostgreSQL 16 (RLS, partitions, PITR) + Redis 7 |
| RADIUS | FreeRADIUS 3.2 unmodified, SQL integration |
| Network adapters | TypeScript at launch (MikroTik first); other vendors by adapter contract in Phase 5+ |
| Auth | Argon2id, HTTP-only cookies, TOTP MFA, JWT with effective-permission claims |
| Storage | Local filesystem driver (dev) / S3-compatible (prod) |
| Mail | Console/Mailpit (dev) / transactional provider (prod) |
| Testing | Vitest + Playwright + ephemeral FreeRADIUS test helper + radclient vs lab |
| Processes | `concurrently` (dev) / systemd units (prod VMs) / install script (self-hosted) |

**No Docker anywhere** — native installs on dev machine; systemd on prod VMs; managed PG/Redis/S3 for SaaS.

## 7. Running Modes

| Mode | Startup |
|---|---|
| **Your dev machine** | `docker`-free: install PG/Redis natively → `createdb isp_dev` → `npm ci && npm run db:migrate && npm run db:seed` (seed creates dev owner `dev@local.dev`, MFA off) → `npm run dev:api / dev:web / dev:worker` |
| **Your SaaS (prod)** | Push to main → CI deploys to VMs (systemd) → managed PG/Redis/S3 → run `bootstrap:owner` ONCE (creates Platform Owner, MFA required) → create ISPs via UI. No license check (`PLATFORM_MODE=saas`) |
| **Customer self-hosted** | Their VM → your install script (installs stack, migrations, prompts license key, bootstrap:owner with MFA) → live |

**Bootstrap = one-time command for real deployments** (never manual SQL). Dev seed ≠ bootstrap.

## 8. Staff & Permissions (C-21)

- Everyone from Platform Owner → ISP Owner → Branch Manager → Franchise/Dealer/Sub-Dealer → their staff
- Effective permission = granted (template or custom) ∩ parent's effective — **cannot exceed parent, enforced in DB**
- Permission **loss = instant**; permission **gain = explicit relogin** (parent and children)
- Staff can record payments, activate at locked retail; never touch wallets or reversals
- HRM/payroll: out of launch scope

## 9. Delivery Phases & Timeline (~30 hrs/week baseline)

| Phase | Content | Duration | First release = Phases 1–4 |
|---|---|---|---|
| **1** | Foundation: repo, CI, DB+RLS, auth, tenancy, RBAC engine, audit core, outbox/workers, API conventions, frontend shell, backup restore drill | 5–7 wk | ✓ |
| **2** | CRM + catalog: subscribers, services, packages, imports, bulk ops, role-assignment UI, reseller staff | 5–7 wk | |
| **3** | Billing + financial core: rolling cycles, notices, invoices, ledger, wallets, tax, cash payments, trust/arrears | 7–9 wk | ✓ |
| **4** | RADIUS + MikroTik: FreeRADIUS SQL, PPPoE/Hotspot, CoA/PoD, suspension automation, subscriber portal, load benchmark (20k) | 7–9 wk | ✓ |
| **5** | Partner expansion: reseller portal, settlements, tickets/SLA, SMS adapters, **more router vendors** | 6–8 wk | |
| **6** | FTTH: OLT adapter, ONU lifecycle, diagnostics | 4–6 wk | |
| **7** | Enterprise: public API, gateways, **Zal Pro migration**, hardening, pen test | 6–8 wk | |

**First operational release ≈ 28–38 weeks. Full platform ≈ 46–60 weeks.**

## 10. What Was Explicitly Rejected

Infinite admin wallets · "100% of arrears collection is profit" · unconditional multiple-of-10 DB constraint · rewriting issued invoices on late payment · hard-deleting financial records · forfeiting customer credit · auto-returning sold ONTs · synchronous RADIUS inside money transactions · cooldowns as idempotency · ledger-stored advance invoices · modifying an existing CRM codebase (license + schema + tenancy reasons) · Docker in dev/deploy.

## 11. Immediate Next Steps

1. **Choose new working directory** for the project (pending your answer)
2. Say **"Start Phase 1"** → starter kit generated (monorepo config, Prisma schema + RLS, no-Docker dev setup, local storage driver, FreeRADIUS test helper, systemd templates, Week-1 tasks)
3. Phase 1 → weekly gate reviews → Phases 2–7

---

*This file is the single reference for everything discussed. The detailed documents in `docs/` remain the binding specification.*
