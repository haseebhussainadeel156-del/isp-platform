# Codebase Report & Branch / Area / Partner Decisions

**Date:** 2027-01-02  
**Written in plain, everyday words** so anyone — owner, manager, or developer — can read it easily.  
**Purpose:** (1) Give you a complete picture of everything built in this project so far, and (2) save all the Branch, Area, Partner, and Permissions points in one place so you can think through them at your own pace.

---

# Part 1 — Complete Report of This Codebase

## What This Software Is (In One Paragraph)
This is a **multi-ISP operations platform** — one system that can run many separate internet companies (ISPs) safely on the same server, with each company's data completely separated from the others. It manages offices (branches), service areas, staff and permissions, partner/reseller hierarchies (Franchise → Dealer → Sub-Dealer), internet packages, customer accounts, bills, payments, partner wallets, and a strict double-entry money ledger. It runs **without Docker** on Linux (or Windows for development), and you can create logins **directly with a password** (no email/SMTP server required).

## Quick Snapshot (What Exists Today)

| Piece | Count | Plain-Words Meaning |
|---|---|---|
| **Running programs** (`apps/`) | **4** | The website, the backend server, the background worker, and the daily scheduler |
| **Shared building blocks** (`packages/`) | **11** | Reusable pieces for database, money math, security, permissions, files, UI, etc. |
| **Database tables** (`schema.prisma`) | **63** (+ 53 dropdown/status lists) | Organized filing cabinets for every record in the system |
| **Database change scripts** (`migrations/`) | **11** | Step-by-step history of how the database was built |
| **Permission switches** (`registry.ts`) | **133** | Fine-grained checkboxes controlling who can view, create, edit, or delete each thing |
| **Screens / pages** (`apps/web/`) | **28** | Ready-to-click web pages covering Phases 1, 2, and 3 |
| **Automated test files** | **19** | 13 fast logic test files + 6 full server/database test files |
| **Software version** | **0.1.0** | Phase 1–3 foundation, CRM, and billing core are in place |

*(Phases 1, 2, and 3 code is already built in the repo; Phases 4–7 — RADIUS/MikroTik, FTTH/OLT, payment gateways, and Zal Pro migration — come next.)*

---

## The 4 Programs (Explained Like a Real Office)

Think of the software as 4 workers doing different jobs:

1. **The Website (`apps/web`) — Front Desk**
   - Built with **Next.js 15** and **React 19**.
   - What you, your managers, and your staff see in the browser (port `3000`).
   - Uses our shared look-and-feel library (`packages/ui`) with deep marine + fiber teal styling, collapsible profile pages, table column picker, and simple everyday wording.
2. **The Backend API (`apps/api`) — Office Brain**
   - Built with **NestJS 11** and **TypeScript**.
   - Checks who you are, checks your permissions, checks which ISP/branch you belong to, validates every form, saves data safely to PostgreSQL, and writes an activity log entry (port `3001`).
   - Contains **25 feature folders**: `areas`, `audit`, `auth`, `billing`, `branches`, `bulk-jobs`, `common`, `dashboard`, `database`, `files`, `health`, `imports`, `ledger`, `packages`, `partners`, `payments`, `platform`, `policies`, `pricing`, `rbac`, `search`, `settings`, `staff`, `subscribers`, `types`.
3. **The Background Worker (`apps/worker`) — Errand Runner**
   - Runs slow or repeatable tasks in the background using **Redis + BullMQ** so the website stays fast.
   - Keeps notifications separate from core events, retries safely if something hiccups, moves repeated failures to a "needs attention" queue (dead-letter), and prevents duplicate work.
4. **The Scheduler (`apps/scheduler`) — Alarm Clock**
   - Runs on a timer using a **PostgreSQL safety lock** so even if two copies run at once, a daily job only triggers once.
   - Handles daily tasks safely even across daylight-saving time changes and catches up missed runs after a restart.

---

## The 11 Shared Building Blocks (`packages/`)

| Package | What It Does (Plain Words) |
|---|---|
| `database` | Database design (`schema.prisma`), 11 migration files, safety locks (RLS), seed scripts |
| `domain` | Pure business math: exact money math (no decimal glitches), custom-day pricing (1–365 days), month-end date snap-back (Jan 31 → Feb 28 → Mar 31), billing/partner rules |
| `config` | Environment settings check, tenant/branch setting rules, secret-reference protection (`env:`/`vault:`/`kms:` only), module on/off switches |
| `auth` | Password scrambling (Argon2id), login tokens (JWT), 2-step verification (TOTP), one-time recovery codes, encrypted secret storage |
| `rbac` | The 133 permission switches, 9 starter role templates, and the "no one can give more power than they have" rule |
| `audit` | Writes tamper-proof activity records and automatically hides passwords/secrets before saving |
| `queue` | Safe "save-then-send" task queue (outbox/inbox) so jobs survive crashes and never run twice |
| `storage` | Saves uploaded files safely on local disk (with an S3-ready plug-in slot for later) |
| `api-client` | Shared helper the website uses to talk to the backend API (plus auto-generated route list from OpenAPI) |
| `ui` | Shared buttons, boxes, tables (with column chooser), modals, pop-up messages, and styling |
| `testing` | Shared test utilities folder |

---

## Every Screen in the Website (28 Pages)

### Sign-In & Overview
- `/login` — Sign in with email & password (optional workspace slug, 2-step code, or recovery code)
- `/accept-invite` — Optional invite link page (only needed if you ever turn on email invites later)
- `/` — Automatically sends you to Dashboard or Login
- `/dashboard` — Summary cards scoped to what you're allowed to see
- `/search` — Global search across customers, packages, partners, and staff

### Platform & Company Setup
- `/platform` — **Platform Owner only:** create new ISP companies (with direct password — no email needed), list ISPs, enter an ISP with a recorded reason, view platform activity log, check system health
- `/branches` — Add, edit *(see bug note in Part 2)*, pause/activate offices, and see partner/staff/customer counts per branch
- `/areas` — Tree of service areas (Region → City → Zone → Street) and operational area groups
- `/settings` — Company currency, timezone, language, rounding step, MFA requirement, module switches, and external secret references
- `/roles` — View the 9 starter role templates and all 133 permissions (greys out ones you don't own)
- `/staff` — View, add (direct password, no email needed), edit permissions (template or custom), and disable staff accounts

### Partners & Wholesale
- `/partners` — Partner hub
- `/partners/franchises` — Manage Franchises (top tier)
- `/partners/dealers` — Manage Dealers (under Franchises)
- `/partners/sub-dealers` — Manage Sub-Dealers (under Dealers)
- `/partners/tree` — Visual tree showing who sits under whom
- `/partners/[id]` — Full scrollable partner profile: details, downline, assigned customers, package rates, wallet & history, permissions & limits, tax settings, and activity log

### Packages, Pricing & Customers
- `/packages` — Internet plans, speed/quota/expiry settings, versions, and publishing
- `/policies` — Vendor-neutral network speed/IP/session policies with preview
- `/pricing` — Customer price agreements and rounding rules (never below seller's wholesale cost)
- `/subscribers` — Full customer list with search, filters, saved views, and bulk actions
- `/subscribers/[id]` — Full scrollable customer profile: overview, plans/services, bills, notes, documents, and activity log

### Money & Billing
- `/billing` — Subscriptions, day-before renewal notices, billing runs, issued bills/invoices, credit notes, and tax settings
- `/payments` — Cash and manual bank payment entries, receipts, choosing which bills a payment settles, customer credit balance, and staff cash handover tracking
- `/ledger` — Accounting chart of accounts, financial periods, balanced journal entries, trial balance, profit & loss, arrears aging, and mismatch alerts

### Tools & Safety
- `/imports` — Dry-run & import customer CSV files safely + download expiring exports
- `/bulk-jobs` — Run big batch actions (change owner, suspend, terminate) with preview, progress, and per-item results
- `/audit` — Read-only activity log with filters for action, success/denied, and request tracking ID

---

## How Safety, Data Isolation & Money Work (Plain Words)

1. **Every ISP is locked in its own box (RLS):**
   - The database itself has locks on tenant tables. Even if a developer forgets a filter in code, PostgreSQL blocks one ISP from seeing another ISP's rows.
   - The app runs with a restricted database user (`isp_app`) — secret tables (recovery codes, reset tokens) are completely off-limits to it.
2. **Permissions never grow silently (Parent-Bounded RBAC):**
   - Nobody can create a staff member with more permissions than they have themselves.
   - If you **remove** a permission from someone (or their manager), they lose access **immediately**.
   - If you **add** a permission to someone, they must **log out and log back in** before it turns on.
3. **Tamper-proof activity log:**
   - Every important change and every "access denied" attempt is recorded with who did it, when, and a tracking ID.
   - Nobody — not even the app itself — can edit or delete old activity log entries (enforced inside PostgreSQL).
   - Passwords, tokens, and secret keys are automatically replaced with `[redacted]` before saving.
4. **Money rules you can trust:**
   - All money is stored as exact whole numbers (smallest unit like cents/paisa) — never rounded-float decimals that drift.
   - Every financial entry must balance (money out = money in) — the database refuses unbalanced entries.
   - Reminder notices (Day −7) are **not** real debt and carry zero tax or ledger entries.
   - Cash and manual bank entry only at launch (online payment gateways come later).
   - Income counts when real cash is received (cash-basis).
   - Wallets are like piggy banks funded 1:1 by real cash. Moving money between piggy banks never creates fake money.
5. **Backups & Linux automation:**
   - Built-in Linux scripts: `scripts/dev-setup.sh`, `scripts/redis-start.sh`, `scripts/verify-linux.sh`, `scripts/backup.sh`, `scripts/restore-drill.sh`, `scripts/load-check.mjs`.
   - Nightly backup timer templates live in `infra/systemd/`.
   - GitHub Actions runs automated Linux tests with real PostgreSQL 16 + Redis 7 on every push.

---

## What Is Built vs. What Comes Next

- ✅ **Phase 1 — Foundation:** Multi-ISP setup, login/2FA/recovery, permissions, activity log, background jobs, file storage, settings, web shell, backups, Linux CI.
- ✅ **Phase 2 — CRM & Service Catalog:** Areas, packages & versions, policies, pricing layers, customers, services, bulk jobs, CSV import/export, partner hierarchy, wallet shell, saved views, search.
- ✅ **Phase 3 — Billing & Financial Core:** Double-entry ledger, fiscal periods, tax engine, subscriptions, renewal notices, billing runs, invoices, credit notes, manual cash/bank payments, wallet deposits/transfers/IOU/pending rule, trust activation, arrears, reports & cash custody.
- ⬜ **Phase 4 — Network (RADIUS & MikroTik):** Live PPPoE/Hotspot logins, speed enforcement, disconnect/reconnect, IP pools, auto-suspend on expiry, customer portal v1, 20k-subscriber load benchmark.
- ⬜ **Phase 5 — Partner & Support Depth:** Reseller self-service portal, commission settlements, tickets & SLA, SMS/email providers, more router vendors.
- ⬜ **Phase 6 — FTTH & Field Ops:** OLT/ONU discovery, optical diagnostics, equipment inventory, work orders.
- ⬜ **Phase 7 — Enterprise & Launch Extras:** Public API, online payment gateways, live migration from Zal Pro, full hardening & security review.

---

# Part 2 — Branch, Area, Partner & Permissions Review

Everything below summarizes our discussion so you can think through it before we change any code.

## Question 1: Should a Branch fall under the Partner category?

**Recommendation: No — keep Branch and Partner separate.**

| | **Branch** | **Partner (Franchise / Dealer / Sub-Dealer)** |
|---|---|---|
| **What it is** | **Your own company's office or region** (Head Office, North Office, etc.) | **An external seller / business** buying from you |
| **Money / Wallet** | No wallet, no wholesale buying, customers & cash belong directly to your ISP | Own prepaid **wallet**, wholesale & retail pricing, trust-activation risk, margin |
| **Login & Permissions** | Doesn't log in itself — **staff / Branch Managers** log in and get assigned to it | Has a partner login and can have its own sub-staff |
| **Where it sits** | **Above** staff and partners (`Partner.branchId` already points to a Branch) | **Inside** a branch, owning dealers and customers |

**Why not merge them?** If internal offices became "partners", every branch would get tangled up with wholesale rates, wallet balances, credit limits, and profit margins — making accounting and reporting confusing and risky.

**The one exception:** If an "office" actually funds a wallet and buys internet at wholesale from you like an independent business, then treat **that** office as a **Franchise (Partner)**, not a Branch.

---

## Question 2: How do you "log in as a branch" and give it permissions?

A Branch is a **location**, not a person — so a Branch itself shouldn't have a username/password. Instead:
1. Create the Branch (e.g. *North Office*).
2. Create a **Branch Manager** (a staff account) assigned to *North Office*.
3. Give **permissions to that Branch Manager's login** (start from the `Branch Manager` template, then customize).

The Branch Manager can then create cashiers, support staff, or sales agents **inside their own branch**, and those staff can never get more permissions than the manager has.

---

## What a Branch Manager CAN and CANNOT Do Today

### CAN do right now (default `Branch Manager` template)
- View & edit their own branch's name/status *(see Bug #1 below)*
- View & manage areas and departments
- View, add, and update staff **only inside their own branch**
- View, create, and edit customers; activate, renew, suspend, and reconnect services (**branch-scoped**)
- View invoices and record payments (**branch-scoped**)
- View packages (read-only — cannot change company-wide package prices)
- View settings, activity log, and files; upload files
- Dashboard, global search, imports, and bulk jobs all already filter by `branchId`

### CANNOT do by default (kept with ISP Owner / Finance Manager)
- Create new branches
- Edit company-wide packages, pricing, or company-wide settings
- Void/credit invoices, process refunds/reversals, or close financial periods
- Disable staff accounts (`identity.user.disable`)

*(Any individual permission can still be added or removed per person — up to the parent's own ceiling.)*

---

## 4 Real Gaps / Bugs Found in the Current Code

These are confirmed directly in the repo right now:

1. **Branch `code` edit is silently ignored (Bug):**
   - On `/branches`, the **Edit** popup sends `{ name, code }` to `PATCH /branches/:id`.
   - In `apps/api/src/branches/branches.service.ts`, `updateBranchSchema` only accepts `{ name, status }` — so changing a branch's code looks like it worked, but doesn't save.
2. **`Branch Manager` template has ZERO partner permissions (Gap):**
   - `apps/api/src/partners/partners.service.ts` already filters partners by branch (`auth.branchId`).
   - **However**, the default `branch_manager` role template in `packages/rbac/src/templates.ts` has **no `partner.*` permissions at all** — so a Branch Manager can't even view partners in their own branch unless the owner manually ticks them.
3. **Audit log, Files, and Ledger are NOT branch-filtered yet (Security Gap):**
   - `audit.controller.ts`, `files.service.ts`, and `ledger` do not filter by `auth.branchId`.
   - Because `system.audit.read` and `system.file.read` **are** in the default `branch_manager` template, a Branch Manager can currently see activity records and uploaded files from **other branches** too.
4. **No Partner ↔ Area link & no Branch Detail page (Feature Gap):**
   - `StaffAreaScope` exists (assign areas to *staff*).
   - There is **no `PartnerArea` table** (you cannot assign areas to a partner).
   - `Area` has **no `branchId`** (areas aren't directly tied to a branch).
   - `/branches` is just a flat list — there's no Branch Detail page to manage a branch's address/phone, staff logins, Branch Manager creation, areas, or partners in one place.

---

## Your Decision Checklist (Think About These & Reply When Ready)

Tick or reply with your choices, and I'll write a step-by-step plan before making any code changes:

### 1. Branch vs. Partner structure
- [ ] **Keep separate** *(recommended)*: Branch = your own office; Partner = external reseller with wallet/wholesale.
- [ ] **Other:** *(explain if any of your branches actually use a prepaid wallet)*

### 2. Branch Manager & Partners
- [ ] Give Branch Manager **no partner access** by default (owner manages all partners).
- [ ] Give Branch Manager **view-only** access to partners in their branch.
- [ ] Give Branch Manager **full manage** access (view, add, edit) to partners in their branch *(still bounded by ceiling)*.

### 3. Branch Manager data privacy (Security fix)
- [ ] **Restrict Audit Log & Files to the manager's own branch** *(recommended)*.
- [ ] Keep them ISP-wide.
- [ ] Should Branch Managers also be blocked from seeing other branches' ledger/reports? *(Yes / No)*

### 4. Assigning Areas to Partners & Branches
- [ ] **Soft assignment** (used for organizing, filtering, and reports — partners can still register customers in any area).
- [ ] **Strict assignment** (partners/branches can **only** add/view customers inside their assigned areas).
- [ ] **Can two partners share the same area?**  `[ ] Yes (overlapping)` / `[ ] No (exclusive to one partner)`
- [ ] **Should Areas also belong to a Branch?**  `[ ] Yes` / `[ ] No (keep tenant-wide)`

### 5. Branch Management Screen Upgrades
- [ ] Fix the silent `code` edit bug.
- [ ] Add a **Branch Detail page** (`/branches/[id]`) with:
  - Details (name, code, status, phone, address)
  - Staff & Logins (quick **"Add Branch Manager"** / staff button right inside the branch)
  - Assigned Areas
  - Partners inside this branch
  - Branch settings (timezone/language/MFA)

---

## Plain-Words Glossary

- **Tenant / ISP workspace:** One internet company inside the platform, completely isolated from every other company.
- **RLS (Row-Level Security):** A database lock that guarantees one ISP cannot read another ISP's rows.
- **Role template:** A starter pack of permissions (like *Branch Manager* or *Cashier*) so you don't have to tick 30 boxes by hand every time.
- **Ceiling:** The rule that nobody can give another user a permission they don't have themselves.
- **Double-entry ledger:** Accounting style where every money move is recorded on both sides (where it came from + where it went), so books always balance.
- **Migration:** A safe, numbered script that updates the database structure without losing data.
- **Outbox / Worker:** A safe to-do tray so background tasks finish reliably even if the server restarts.
