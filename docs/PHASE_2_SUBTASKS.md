# Phase 2 — Sub-Part Breakdown (Working Checklist)

## Phase 2 — CRM & Service Catalog (Working Checklist)

**Companion to:** Master plan §33 Phase 2 · same Definition of Done rules as Phase 1
**Phase goal (plain words):** put the "furniture" in the foundation — real customers, real packages, and the everyday screens your staff will live in. **No billing yet** (that's Phase 3): activation exists but never claims money moved.
**Effort unit:** 1 session = focused 2–4 hr block. Target: ~30–38 sessions.
**Status legend:** ✅ exists · 🔨 scaffolded/needs completion · ⬜ to build
**Enters after:** Phase 1 gate approved.

---

## STAGE E — Catalog Foundation (~7–9 sessions)

### E1. Areas & geography · ✅
- ✅ Area tree (region → city → zone → street), tenant-scoped, cycle-proof, no delete with dependencies
- ✅ Area groups (operational grouping, separate from the tree)
- ✅ Staff area scopes (independent of branch scope, per §9.3)
- ✅ CRUD API + screens: tree view, drag/rename, safe-delete messages
- **Done when:** creating an area tree + group + staff area-scope works; deleting a parent with children is blocked with a clear message; all audited.

### E2. Package catalog + versioning (§11.1–11.2) · ✅
- ✅ Package entity: name, code, service type, visibility, enabled state
- ✅ Versioning: published packages are versioned; edits = new version; subscriptions pin a version snapshot
- ✅ Billing-cycle config: fixed days / calendar month / fixed-date expiry (WS-CAL rules)
- ✅ Bandwidth: down/up, burst, priority; quota (data + session time) + exhaustion behavior (§11.5)
- ✅ Validated expression allow-list for tax/fee formulas (no arbitrary scripts — §11.4)
- **Done when:** create → publish → edit (new version) → old subscription still pinned to old version (test proves the snapshot).

### E3. RADIUS policy model (vendor-neutral, §16.3) · ✅
- ✅ Policy entity: rates, burst, priority, IP (v4/v6/prefix), VLAN, DNS, timeouts, session limits, quota profile, expired/disabled fallback
- ✅ Compile preview: policy → future vendor attributes (stub compiler now, MikroTik in Phase 4); unknown-attribute warnings
- ✅ Policy versions + publish flow (activation requires preview)
- **Done when:** a policy can be created, previewed, published, versioned; compiler stub emits a readable "would send" preview with warnings.

### E4. Allocation rules (time/day bandwidth) · ✅
- ✅ Rule entity: per-day-of-week + hourly intervals, precedence, overlap resolution
- ✅ No-match fallback + minimum transition debounce (§11.3)
- ✅ Evaluation engine as a pure function + golden tests (offline at transition, DST boundary)
- **Done when:** given a policy + allocations, the engine returns the correct rate for any instant (table-driven tests incl. DST and no-match cases).

### E5. Price layer wiring (C-18/C-19) · ✅
- ✅ Package standard retail; reseller-assignment carries wholesale + reseller retail; customer-level agreement table (effective-dated)
- ✅ Resolution order: customer price → reseller retail → package standard; floor = reseller's wholesale
- ✅ Proration calc service: `monthly × days ÷ 30`, exact minor units, single rounding, any days 1–365 (WS-CAL-006)
- **Done when:** golden tests: 13-day case in USD (exact cents) and PKR (step-rounded suggestion); below-cost override blocked without admin override.

---

## STAGE F — Subscriber CRM (~9–11 sessions)

### F1. Subscriber & service entities · ✅
- ✅ Subscriber account (identity/contact/address/commercial groups, §10.1) — separate from Service
- ✅ Service entity: own lifecycle, package-version pin, credential reference, connection type, NAS group placeholder (Phase 4), policy link
- ✅ Custom fields (tenant-defined, typed, validated) + tags + notes
- ✅ State machines per master plan Appendix A: account states + service states as explicit transitions (only defined commands transition)
- **Done when:** subscriber + service + custom fields CRUD works; invalid state transitions are rejected by the domain layer (table-driven tests).

### F2. Subscriber 360° profile · ✅
- ✅ Profile header (reference, contact, owner, service summary, due summary placeholder, freshness)
- ✅ Sections: overview, services, billing (empty until Phase 3), usage (placeholder), tickets, documents, notes, activity (audit-backed timeline)
- ✅ Permission- and state-dependent actions on the profile (activate, suspend… — wired but network-safe)
- **Done when:** profile renders all sections with real or clearly-empty data; every visible action checks permission server-side (test: hidden ≠ authorized).

### F3. Subscriber creation flow (§10.2) · ✅
- ✅ Multi-section form: identity → contact → address → commercial → service → preview → commit
- ✅ Duplicate detection: normalized phone/email/identity/username; show matches; override needs permission + reason
- ✅ Creation commits CRM records transactionally; emits `subscriber.registered` / `service.activation_requested` via outbox (no network calls)
- **Done when:** full creation flow passes E2E; duplicate override is audited; outbox events visible in job dashboard.

### F4. Activation / renewal / suspension (money-safe, §10.4–10.6) · ✅
- ✅ Activation: dates + proration preview (uses A5/E5 calc), invoice behavior flag (Phase 3 fills money), provisioning queued only
- ✅ Renewal idempotency: unique key per subscription + target period (dupes impossible — test double-click + scheduler replay)
- ✅ Suspension / grace / expiry / termination transitions with explicit commands; reconnection re-evaluates current state (never blind reverse)
- **Done when:** lifecycle E2E: create → activate → renew → grace → suspend → reconnect → terminate, all states + audits correct; renewal replay creates exactly one record.

### F5. Bulk operations framework (§10.8) · ✅
- ✅ Common job framework: selection snapshot (saved filter), preview with affected count, item-level results, checkpointing, cancellation, partial-success reporting
- ✅ First consumers: bulk owner-change, bulk suspend, bulk terminate
- **Done when:** 1,000-item bulk job: preview → run → item results show successes/failures separately; cancel mid-run leaves completed items done and rest cancelled — no lies in the summary.

### F6. Import / export (§10.7) · ✅
- ✅ Versioned CSV template + field dictionary; upload to private storage
- ✅ Validate-only dry run: per-row errors, counts; duplicate policy (reject/update/skip) explicit
- ✅ Async execution in bounded batches; idempotent retry of failed rows; original file checksum + mapping stored
- ✅ Exports: scope-checked at generation, async above threshold, auto-expiry, access-logged
- **Done when:** 5,000-row import with 3% bad rows: dry run + import + failed-row retry all pass; export of 10k rows produces scoped, expiring file.

---

## STAGE G — Partner Basics & UI Depth (~7–9 sessions)

### G1. Partner entity & Model A wiring (WS-PRO-001) · ✅
- ✅ One `partners` entity + typed hierarchy (no per-tier tables); parent lineage immutable to resellers
- ✅ One-tier-down creation enforcement (Franchise→Dealer→Sub-Dealer; all tiers own direct customers)
- ✅ Admin downline-reassignment tool with pricing validation gate (downstream ≥ new upstream ≥ base)
- **Done when:** hierarchy tests: wrong-tier creation rejected; lineage change blocked for resellers; admin migration tool validates the whole chain before committing.

### G2. Partner wallet shell (no money yet) · ✅
- ✅ Wallet entity + journal lines wired to the Phase 3 ledger design (§14/WS-WAL) — **schema now, postings in Phase 3**
- ✅ Wallet statement view (reads journal); holds/pending fields ready for C-17 2-hour pending rule
- **Done when:** wallet statement renders empty correctly; schema review vs Addendum A passes (reversible checkpoint — schema only).

### G3. Package assignment to partners · ✅
- ✅ Assignment screen: reseller + package → wholesale + reseller retail (two fields, C-19)
- ✅ Whole-chain validation on save (`downstream ≥ upstream ≥ base`, WS-RATE-001) with clear error listing the offending link
- ✅ Rate versioning + effective dates; grandfathering policy switch (WS-RATE-003)
- **Done when:** $15/$18/$24/$28 chain saves; entering $20 for a Dealer under an $18 Franchise is rejected with a precise message; rate history queryable.

### G4. Search, saved views & list UX polish · ✅
- ✅ Global search: subscribers, packages, partners, staff (scoped, server-side, fast)
- ✅ Saved personal/shared views with explicit scope; URL-backed filters everywhere
- ✅ Bulk-action UX: preview → confirm → progress → item results (consumes F5 framework)
- **Done when:** searching 20k synthetic subscribers returns < 500 ms p95; saved view restores exactly; shared view invisible outside its scope.

### G5. Synthetic data generator · ✅
- ✅ `packages/testing` generators: N tenants/branches/partners/subscribers with realistic distributions (for G4 + Phase 3 billing-load tests)
- **Done when:** `npm run gen:data -- --subscribers=20000` completes and G4 performance test runs against it.

---

## Checkpoints & Gate

| Demo point | After | You see |
|---|---|---|
| **CP-1** | Stage E | Package created → versioned → policy preview → allocation engine table results |
| **CP-2** | Stage F | Full subscriber lifecycle click-through + import with errors |
| **CP-3** | Stage G | Partner hierarchy + assignments + 20k-row list performance |
| **Gate** | End | Exit criteria below |

**Phase 2 exit gate (master plan §33):** *"End-to-end subscriber creation and service lifecycle works with permissions, idempotency, import errors, bulk previews, and audit history. Package changes preserve historical snapshots."*

**Explicit non-goals for Phase 2 (resist scope creep):** no invoices, no payments, no ledger postings, no RADIUS/network calls, no portals, no gateways. Activation queues provisioning; money waits for Phase 3.

## Totals

| Stage | Sessions | Cumulative |
|---|---|---|
| E — Catalog | 7–9 | ~2.5 wks |
| F — Subscriber CRM | 9–11 | ~5.5 wks |
| G — Partners & UX | 7–9 | ~8 wks |

*(Matches the 5–7 week estimate with G4/G5 partially parallelized.)*
