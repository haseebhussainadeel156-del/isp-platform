# Launch Scope, Solo-Delivery Strategy, and Milestone Baseline

**Part of:** Master Implementation Plan **v0.3.0**
**Date:** 2026-12-20
**Closes stress-test findings:** S1-1 (schedule), S1-2 (solo capacity), S1-4 (traceability), S2-1 (scale), S2-3 (verification environment)
**Decisions applied:** C-07…C-14 from DECISIONS_REGISTER.md

---

## 1. Launch Scope Lock (First Operational Release)

Sized for one developer + AI assistance at 5k–20k subscriber scale. Everything below is a commitment; everything else is deferred by default.

### 1.1 IN scope at first release

| Area | Content |
|---|---|
| Foundation | Tenancy (multi-ISP), branches, areas, users, roles/scopes, audit (money/security events transactional), settings |
| CRM | Subscribers, services, credentials, addresses, documents (basic), import/export CSV, bulk ops (bounded) |
| Catalog | Packages + versions, RADIUS policies, allocations (time/day), taxes/fees (config-driven per C-07) |
| Billing | Rolling cycles + fixed days, renewal notices (pro forma), invoices, credit notes, proration (fixed-30 + calendar), dunning, grace |
| Payments | **Cash + manual bank entry only** (C-08); payment-intent schema present, gateways deferred |
| Accounting | Double-entry ledger, wallet liabilities, partner deposits/transfers, fiscal periods, core reports (ledger, collections, arrears aging, P&L) |
| Wholesale | Addendum A: trust activation, arrears, reseller allocation, rate cascade, Model A, ONT ownership |
| Network | FreeRADIUS integration, NAS mgmt, PPPoE + Hotspot, IP pools (IPv4 first), CoA/Disconnect, suspension automation, desired/observed reconciliation, MikroTik adapter |
| FTTH | One OLT vendor adapter, ONU discovery/mapping/diagnostics, subscriber-ONU link (hardware confirmed C-09) |
| Support | Tickets (basic lifecycle + replies), notices |
| Portals | Subscriber portal (status, usage, invoices, tickets), reseller portal (wallet, subscribers, collections), captive portal deferred |
| Comms | SMS/email via generic HTTP adapters, templates, delivery logs (no bulk campaigns at launch) |

### 1.2 OUT of first release (ordered deferral)

Payment gateways (C-08) → vouchers/prepaid cards → captive portal → advanced commissions (commission model beyond wholesale) → inventory/procurement beyond ONT basics → work orders/field service → API/webhooks public surface → white-label → multi-language UI beyond string externalization → inventory full module → HRM/payroll (never in scope per v0.2.0 §2.4) → network-agent (Rust) unless benchmarks demand (C-11).

### 1.3 Scale targets (C-12)

- Subscribers: 20,000; concurrent sessions: 10,000; interim interval: 300 s → ~33 accounting events/s steady, benchmark peak 3× (100/s) incl. retransmits.
- Billing run: 20,000 invoices/night within 60 min.
- Portal: 200 req/s read; admin UI p95 < 500 ms at stated data volumes.

## 2. Solo-Delivery Strategy (C-14)

### 2.1 Role mapping (from master plan §34.1)

| Required responsibility | Filled by |
|---|---|
| Product owner / domain expert | You |
| Finance/accounting reviewer | You + golden examples reviewed against Addendum A (external accountant optional, Phase 3) |
| Tech lead / backend / frontend | You + AI-assisted engineering |
| UX/design | Original design system, template-based, accessibility-informed (downgraded from WCAG 2.2 AA per S3-6 to "keyboard-navigable, contrast-checked, semantic HTML") |
| QA | Automated invariants (§30.2/§30.3 suites are mandatory) + scripted E2E; manual UAT = you |
| DevOps/ops | Native systemd deployment profile (no Docker, C-22), managed Postgres/Redis for SaaS, monitored backups |
| Network engineer | You + lab hardware (C-09) + FreeRADIUS community configs |
| Migration specialist | You + Zal Pro schema discovery (WS-MIG) |

### 2.2 AI-assisted engineering workflow (binding)

1. Every vertical slice starts from requirement IDs (master plan §3.2 + Addendum A) — no code without a linked ID.
2. Invariants-first: the §30.2 financial invariant suite and §30.3 tenant-isolation suite are written **before or with** the feature they guard.
3. Each phase ends with a self-run stress test (adversarial review of code + docs against the phase exit gate) recorded in a phase-review file before moving on.
4. ADRs (Appendix E) are written when the decision is made, not retrospectively; ADR-013 amended per C-11 (TypeScript-only at launch).
5. Key-person mitigation: everything in git from day 1; ADRs + runbooks current; AI session logs referenced in commits; documented restore drill quarterly.

### 2.3 Verification environment (S2-3)

- Dev machine: native installs, no Docker (C-22) — native PostgreSQL, native/portable Redis, FreeRADIUS via ephemeral test helper or lab VM, console/Mailpit mail driver, local filesystem storage; simulated NAS via `radtest`/pyrad scripts. CI and all deployment targets are Linux-only (Ubuntu LTS).
- Lab: your MikroTik units (inventory models/firmware before Phase 4 — N-002) + OLT (N-007 before Phase 6).
- SaaS staging: single small VPS + managed Postgres; production sizing deferred until §1.3 benchmarks run.
- Estimated recurring infra: dev €0 (local), staging ~$20–40/mo, production sized post-benchmark.

## 3. Milestone Baseline (S1-1)

Assumption: ~30 focused hours/week, AI-assisted. Estimates are planning baselines (±40%), refined after Phase 0/1 reality check. Calendar dates start at Phase 1 kickoff, T0.

| Phase | Content (abridged) | Baseline duration | Exit evidence |
|---|---|---|---|
| P0 close-out | Traceability matrix, golden billing examples, Zal Pro schema discovery, UI sitemap/prototype | 2–3 wk | This phase-gate approved (already in progress) |
| P1 Foundation | Repo/CI, identity, tenancy, RBAC, audit core, outbox/worker, backups + restore drill | 5–7 wk | Cross-tenant tests pass; restore demonstrated |
| P2 CRM + catalog | Subscribers, services, packages, imports, bulk framework | 5–7 wk | Lifecycle E2E with permissions + idempotency |
| P3 Billing + financial core | Scheduler, notices→invoices, ledger, wallets (cash-only), arrears (Addendum A core) | 7–9 wk | §30.2 invariants green; golden examples pass |
| P4 RADIUS + MikroTik | FreeRADIUS SQL, sessions, CoA/PoD, IP pools, suspension automation, subscriber portal v1 | 7–9 wk | Lab acceptance on your MikroTik; 20k-subscriber load benchmark |
| **First operational release** | Hardening, migration dry-run, docs | 2–3 wk | Release checklist (§37) signed |
| P5 Partner expansion | Reseller portal, rate cascade UI, settlements, tickets/SLA depth, SMS adapters | 6–8 wk | Partner finance reconciles; scope tests cover descendants |
| P6 FTTH | OLT adapter, ONU lifecycle, diagnostics | 4–6 wk | Real-OLT acceptance |
| P7 Enterprise/hardening | Public API, gateways (C-08 unlock), Zal Pro live migration, pen-test remediation | 6–8 wk | Full §37 + migration rehearsal |

**Total to first operational release: ~28–38 weeks.** Full platform: ~46–60 weeks. Slippage rule: scope is cut from §1.2 deferral list before dates move.

## 4. Traceability Baseline (S1-4 / C-13)

- Source basis: Zal Pro/Ultra public docs (already captured in master plan §3.1 + research), Addendum A, and the supplied plan v3.1.
- The §3.2 feature matrix is populated per module **at the start of that module's phase**, not upfront (avoids 600-row speculative doc); each row carries source URL/reference, disposition, release, verification.
- §38.5 screenshot checklist retired; undocumented-behavior risk accepted and handled via §38 change control.

## 5. Updated Planning-Phase Scorecard

| Criterion | v0.2.0 | Now |
|---|---|---|
| Tenancy unambiguous | PASS | PASS |
| Money rules | PARTIAL | **PASS** — Addendum A journals + C-07/08; F-001/F-002 accountant review scheduled Phase 3 |
| Billing periods | PARTIAL | **PASS** — WS-CAL rules + golden examples mandatory pre-P3 (F-004 resolved in Addendum §6) |
| Reseller model | PARTIAL | **PASS** — Addendum A complete (trust/arrears/cascade/Model A) |
| Launch hardware | FAIL | **PASS** — C-09 confirmed; N-002/N-007 inventories are phase-entry tasks |
| Deployment | PASS | PASS |
| Owners/due dates | FAIL | **PASS** — §3 baseline + §2.1 role owners |
| Traceability matrix | FAIL | **PASS (method)** — §4; per-module population scheduled |
| Charter/schedule/budget | FAIL | **PASS** — §2.3 + §3 |
| Scale targets | FAIL | **PASS** — §1.3 |

**Remaining gate condition:** your approval of v0.3.0 (master plan amendments + Addendum A + this document) closes the planning phase.
