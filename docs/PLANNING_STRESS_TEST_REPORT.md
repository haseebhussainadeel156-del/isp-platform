# Planning-Phase Stress-Test Report — Master Implementation Plan v0.2.0

**Date:** 2026-12-20
**Method:** Full-document adversarial review (all 2,682 lines) against the plan's own Phase 0 exit gate, standard planning-phase deliverables, and newly confirmed project constraints (solo developer, public-docs-only traceability, F: drive plan as requirements source).
**Verdict:** **CONDITIONAL PASS — planning phase may not close until 6 S1 items are resolved.**

---

## 1. Exit-Criteria Scorecard

Plan's own Phase 0 exit gate: *"No unresolved P0 ambiguity in tenancy, money, billing periods, reseller model, launch hardware, or deployment. Open non-launch items have owners and due decisions."*

| Criterion | Status | Evidence |
|---|---|---|
| Tenancy model unambiguous | ✅ PASS | §4.3, §24 tenant keys, RLS, membership rules are fully specified |
| Money rules unambiguous | ⚠️ PARTIAL | §6.3 minor-units/double-entry solid; but F-001..F-010 (CoA, revenue recognition, tax, proration, providers) all TBD |
| Billing periods unambiguous | ⚠️ PARTIAL | §12 engine specified; proration convention, month-end snap-back, late-renewal rule TBD (F-004 + comparison §4.3 item 9) |
| Reseller model unambiguous | ⚠️ PARTIAL | Dual wholesale/commission confirmed; but trust activation, arrears, spread cascade, partner credit missing (v0.3.0 addendum required) |
| Launch hardware known | ❌ FAIL | N-002 (MikroTik lab units), N-007 (OLT vendor) unanswered; no lab access plan |
| Deployment known | ✅ PASS | SaaS + self-hosted confirmed (D-002) |
| Non-launch items have owners/due dates | ❌ FAIL | No schedule, no owners, no due dates anywhere in the plan |
| Feature traceability matrix | ❌ FAIL | §3.2 method defined, matrix itself not built; screenshots now confirmed unavailable — source basis must change to public docs |
| Charter/schedule/budget | ❌ FAIL | Vision + risk register exist; no timeline, effort estimate, budget, or milestone dates |
| Scale/workload targets | ❌ FAIL | §28.1 requires agreed workload; §38.4 checklist unanswered |

**Score: 3 PASS / 4 PARTIAL / 5 FAIL** — exit gate not met.

---

## 2. S1 Findings — Blockers to Closing Planning

**S1-1. No schedule or effort baseline.** §33 explicitly defers time estimates "until team size is known." Team size is now known (solo + AI assistance). A milestone baseline per phase is mandatory before approval. Without it, "planning complete" is unverifiable.

**S1-2. Solo-developer capacity mismatch (highest project risk).** §34.1 lists 11 responsibility areas (product owner, domain expert, accountant-reviewer, network engineer, FTTH engineer, backend, frontend, UX, QA, DevOps, migration). One person cannot staff these in the plan's implied breadth. Required: (a) an explicit solo-delivery strategy document — AI-assisted development workflow, what is deferred vs. built, single-maintainer mitigations from §36 "key-person dependency"; (b) launch-scope reduction decisions (D-006) sized for one person.

**S1-3. Rust boundary unvalidated for solo delivery.** Confirmed decision #5 mandates Rust for network services "where it provides clear benefit." For a solo developer, Rust adds a second language, slower iteration, and hiring/continuity risk with no near-term need — FreeRADIUS handles AAA and a TypeScript worker can handle CoA/provisioning at launch scale. **Proposed default: defer Rust (ADR-013 amended to "TypeScript-first, Rust reserved for a later measured need"); revisit at Phase 4 benchmark results.**

**S1-4. Traceability source is unresolved.** Phase 0 assumed stakeholder screenshots. User has confirmed: public documentation only. Required: rebuild §3.2 matrix rows from Zal Pro/Ultra public feature lists + the F: drive plan; record the limitation (undocumented UI behaviors will surface during build and flow through §38 change control) as an accepted risk.

**S1-5. Jurisdiction and providers unknown (D-003, F-010).** Tax rules, invoice legality, data retention, and gateway adapters all branch on jurisdiction. Evidence in the workspace (JazzCash/Easypaisa context) suggests Pakistan but this MUST be confirmed, plus: initial payment providers, initial language (D-005), and accountant access for F-001/F-002 golden examples. **Proposed defaults: Pakistan; JazzCash + Easypaisa first; English UI; user acts as business/accounting approver.**

**S1-6. Launch hardware and migration source unknown (N-002, N-007, §32).** Phase 4/6 exit gates require real lab hardware; migration scope (§32.2) requires knowing the current system. Required answers: which MikroTik models/firmware are in production, whether any OLT is in scope for launch, whether an existing system (e.g., current Zal Pro/Excel-based operation) must be migrated at launch or later.

---

## 3. S2 Findings — Must Resolve Before Phase 1 Starts (not blocking planning closure)

**S2-1. Scale targets undefined.** §38.4 asks for subscribers/sessions/retention now and at 2 years. Every performance benchmark in §28 depends on it. Needs even a rough commitment (e.g., "≤5,000 subscribers, ≤2,000 concurrent sessions, interim 300s").

**S2-2. Trust-arrears addendum absent.** Comparison report §7 lists 8 workflows to adopt with corrected semantics (advance renewal notices as pro forma documents, trust activation, non-FIFO allocation, spread cascade with monotonic-chain validation, partner credit ledger, ONT ownership, snap-back rules, revenue forecast). v0.3.0 must add these as corrected requirement IDs with journal mappings and acceptance tests.

**S2-3. Verification environment for solo dev.** Plan requires network lab (§30.4), staging (§31.1), restore drills (§28.4). Solo budget/infrastructure plan needed: what runs on the dev PC (Docker Compose + simulated NAS via radtest), what real hardware is available, what hosting is budgeted.

**S2-4. UAT/acceptance sign-off roles undefined for solo context.** §37 requires "product/domain owner accepts" and "accountant/business UAT signs off." Must name the human(s) — presumably the user — and the AI-assisted review protocol that substitutes for team review.

---

## 4. S3 Findings — Resolve Before the Related Phase

- **S3-1.** §12.3 proration + F-004 golden examples must exist before Phase 3.
- **S3-2.** FreeRADIUS fail-open/fail-closed decision (§16.4) and N-006 hosting topology before Phase 4.
- **S3-3.** OLT vendor selection (N-007) before Phase 6; if no OLT budget, FTTH stays out of launch scope (already implied by phase ordering — make it explicit in D-006).
- **S3-4.** WHM-of-record: whether ISP's own accounting will run inside this platform or in external software (affects §14 scope).
- **S3-5.** Data-retention values (§24.8) need legal confirmation before production, not before planning.
- **S3-6.** §7.5 WCAG 2.2 AA target is expensive for solo delivery — recommend downgrading to "WCAG-informed, keyboard-navigable, contrast-checked" for launch, full AA later.

## 5. Architecture Stress-Test Results (challenged and held)

| Challenge | Verdict |
|---|---|
| Is tenant-aware-from-day-1 justified for solo? | **HOLD.** Retrofitting isolation is a known catastrophic failure mode; cost is paid up-front regardless of team size. |
| Is modular monolith right (vs microservices)? | **HOLD.** Correct for solo. |
| Is double-entry ledger over-engineering for an ISP billing clone? | **HOLD.** The comparison report's found defects (§5.1–5.24) are precisely the bugs a balance-only design produces. |
| Is the audit spec (§8.5, ~180 lines) solo-deliverable? | **PARTIAL HOLD.** Keep transactional audit for money/security events; defer hash-chained manifests, WORM archival, and bulk-item audit partitioning to Phase 7. |
| Is desired/observed-state network reconciliation needed at launch? | **HOLD.** It is the core fix for the reference product's failure modes. |
| Are 65+ entity tables realistic for solo? | **PARTIAL HOLD.** Entity catalog is a baseline, not a mandate; launch subset should be explicitly listed in the v0.3.0 scope section. |

## 6. Verdict and Required Actions

v0.2.0 is architecturally sound and stress-tested well on money/network/tenancy invariants. It fails planning-phase closure on **process artifacts** (schedule, scope sizing, traceability, decisions), not on engineering substance.

**To close the planning phase:**
1. Draft **v0.3.0**: wholesale/trust-arrears addendum + launch-scope lock for solo delivery + Rust deferral + revised traceability method (public docs) + solo-delivery strategy. *(I draft; you review.)*
2. You answer the S1 decision set (jurisdiction/providers, hardware, migration, scale) — proposed defaults provided so you can approve or override in one pass.
3. Build the feature traceability matrix from public docs + F: plan.
4. Write the milestone baseline (phase → duration → exit evidence) from the S1-1 schedule.
5. Re-run this scorecard; 10/10 required for gate approval.
