# Phase 3 — Billing & Financial Core (Working Checklist)

**Companion to:** Master plan §33 Phase 3 · Addendum A (WS-DOC/WS-TRUST/WS-WAL/WS-CAL/WS-TAX/WS-REV) · Decisions C-08, C-15…C-20
**Phase goal (plain words):** money becomes real. Wallets, invoices, tax, trust sales, collections — every number lands in an immutable double-entry ledger, and the reports never lie (C-15).
**Effort unit:** 1 session = focused 2–4 hr block. Target: ~38–46 sessions.
**Status legend:** ✅ implemented & verified (Stages H–K core complete; see notes on deferred/optional items) · ⬜ pending
**Scope guard (C-08):** cash + manual bank only. No gateways, no webhook providers, no vendor billing (C-16) in this phase. Payment-intent schema ships unused.
**Enters after:** Phase 2 gate approved.

---

## STAGE H — Ledger & Money Foundations (~8–10 sessions)

### H1. Chart of accounts, journals, fiscal periods · ✅
- ⬜ Accounts table seeded from master plan §14.2 draft (F-001: user approves mapping; accountant review optional)
- ⬜ Journal header + lines: `sum(debit)=sum(credit)` enforced in DB constraint; exactly one side populated per line; tenant/currency consistency checks
- ⬜ Unique source-event posting keys (duplicate posting impossible at DB level)
- ⬜ Fiscal periods: open / soft-close / hard-close; close checklist; reopen = elevated permission + reason + audit
- **Done when:** a deliberately unbalanced journal is rejected by the database, not just the app; period-close blocks backdated posting.

### H2. Posting service + the Ten Invariants suite (§30.2) · ✅
- ⬜ One application service for every journal posting (no scattered inserts — single choke point)
- ⬜ Automate all ten invariants as tests: balanced journals, webhook-replay equivalence (via replayed job), allocation caps, refund caps, wallet reconciliation, billing retry = no double charge, reversals net correctly, closed-period immutability, concurrent debit caps, report-to-journal agreement
- ⬜ Ledger verification job: journal sums vs cached balances (alert on drift)
- **Done when:** the ten invariant tests run in CI against real Postgres and are red before the feature, green after — this suite is the phase's backbone.

### H3. Golden journal vectors (Addendum A §4 table → executable tests) · ✅
- ⬜ Deposit 1:1 · downstream transfer (deduct-and-add, conserved) · admin loan credit (Dr loan receivable) · promo credit (Dr expense) · trust/paid activation wholesale (Dr wallet liability, Cr wholesale revenue) · margin credits (Dr revenue, Cr upstream liability) · settlement payout · full-chain reversal
- ⬜ Entity-aware: each posting records which legal entity holds the cash (fixes supplied §5.2)
- **Done when:** every row of the Addendum A journal table is a passing test with the $15/$18/$24/$28/$40 example; net wholesale revenue per activation = $18.00 exactly.

---

## STAGE I — Subscriptions, Notices, Invoices, Tax (~12–14 sessions)

### I1. Subscriptions & billing anchors (WS-CAL-001/002) · ✅
- ⬜ Subscription entity: package-version pin, price snapshot, cycle type, anchor rule, auto-renew flag, grace policy, lifecycle state (§12.1)
- ⬜ Anchor engine: rolling same-day-next-month + month-end cap + snap-back; custom-days suspends anchor; late payment re-anchors; fixed-calendar expiry
- **Done when:** WS-T10 passes: Jan 31 → Feb 28 → Mar 31 snap-back; late payment Feb 20 → period Feb 20–Mar 20, anchor 20.

### I2. Renewal notices (pro forma) + month-end void (WS-DOC-001…003) · ✅
- ⬜ Day −N generator (tenant-configurable lead, default 7): zero wallet movement, zero ledger, zero tax
- ⬜ Unique notice key per subscription + target period (dupes impossible — WS-T2)
- ⬜ Month-end sweep: void notices where customer expired + never trusted + no service; restore applied account credit; never touch issued documents; void log written (WS-T3)
- **Done when:** WS-T2 + WS-T3 pass; no ledger row can ever exist for a notice (enforced by code path review + test).

### I3. Billing runs + auto-renewal (§12.2, §12.6) · ✅
- ⬜ Billing run: distributed lock per tenant/window, indexed due selection, run items, one fiscal document per intended charge, postings transactional with issuance, next-dates updated transactionally, run report with failures
- ⬜ Auto-renewal: eligibility check, idempotent renewal per subscription+period (WS-T8), wallet debit attempt, insufficient funds → grace/dunning path, bounded retry schedule (never aggressive loops)
- **Done when:** scheduler killed mid-run → rerun completes with zero duplicates; 20k-subscriber synthetic run finishes < 60 min (C-12 target).

### I4. Invoice lifecycle & documents (§12.4–12.5) · ✅
- ⬜ Draft → issue: tenant-scoped numbering (fiscal prefixes supported, atomic uniqueness), fields locked, ledger posts in same transaction
- ⬜ Paid state derived from allocations/credits only (never hand-typed); overdue derived from due date + terms
- ⬜ Credit notes (line-for-line reversal of original tax), void under fiscal rules only; locked periods → open-period adjustment
- ⬜ PDF: deterministic regeneration or immutable storage (decide per legal requirement, C-07)
- **Done when:** WS-T6 passes; voiding an issued invoice outside fiscal rules is rejected; credit note reverses exact original tax lines.

### I5. Tax engine (WS-TAX-001…006, C-20) · ✅
- ⬜ Tenant config: components (rate, inclusive/exclusive, priority, rounding, applicability), registration number, customer exemptions
- ⬜ Compound toggle via priority order; frozen snapshot on every invoice; notices carry zero tax
- **Done when:** golden tests: compound scenario (GST+PST stacking) and inclusive-price scenario both match hand-computed values to the minor unit; config change never alters old invoices.

### I6. Dunning, grace & notification events (§12.7) · ✅
- ⬜ Dunning schedule engine: pre-due, on-due, post-due, grace start, suspension decision, final termination — each step = channel/template/quiet-hours
- ⬜ Notifications via Phase 1 outbox (console/mail driver fine); **notifications never suspend service** — the policy engine decides separately
- **Done when:** full overdue timeline E2E: due → reminder → grace → suspension-requested (queued, not executed) → reconnection on payment; each step audited with one event each.

---

## STAGE J — Payments, Wallets, Trust & Arrears Management (~14–16 sessions)

### J1. Manual payments & customer credit (§13.4, §13.1 unused-schema) · ✅
- ⬜ Cash/bank entry: method, amount, date, payer, receiver, reference, evidence file, allocation — receipt + ledger posting atomic
- ⬜ Backdating into locked periods prohibited without authorized adjustment
- ⬜ Overpayment → customer account credit (liability); auto-apply only per explicit rules; refund/write-off paths (never silent forfeiture — WS-REV-004)
- ⬜ Payment-intent schema present but unused (C-08)
- **Done when:** payment → receipt → journal in one transaction; duplicate submission (double-click, retry) posts exactly once.

### J2. Reseller-selected allocation (WS-TRUST-005/006) · ✅
- ⬜ Payment tagged to ≥1 invoice; allocations reseller-chosen, immutable once saved; Σ allocations ≤ payment and ≤ outstanding
- ⬜ All allocation options: oldest-first, specific invoice, spread across several, **fund-new-activation (old arrears stay pending)**
- ⬜ "Collect arrears" quick action on profile: pre-filtered open debts → pre-tagged payment flow → receipt
- ⬜ Surplus auto-routes to account credit; receipt itemizes per-invoice split + remaining arrears (WS-T5)
- **Done when:** WS-T5 + WS-T12 pass: allocation across chosen invoices works; fund-new-activation leaves old arrears untouched; cross-partner visibility denied by RLS.

### J3. Wallet operations & the 2-hour pending rule (WS-WAL-001…004, C-17) · ✅
- ⬜ Deposits (1:1), downstream transfers (atomic deduct-and-add), withdrawals, statements (opening/debits/credits/holds/closing)
- ⬜ Admin credit = loan (Dr partner-loan receivable) or promo (Dr expense) — never unbacked value; overdraft only via explicit credit journal
- ⬜ Margin credits land as PENDING for 2h (non-spendable, non-withdrawable); deterministic lock ordering (ascending wallet ID) — no deadlocks
- ⬜ IOU clawback: correction-only negative balance, tenant cap, auto-repay from next earnings/deposit, withdrawals blocked while IOU outstanding
- **Done when:** WS-T1 + WS-T7 pass: concurrent double-activation blocked without deadlock; every wallet movement reconciles to liability journals.

### J4. Trust activation & arrears (WS-TRUST-001…004) · ✅
- ⬜ Trust command: converts open notice → issued invoice (arrears), wallet debit + margin credits from hierarchy/rate snapshot, service stays up, PoD not sent
- ⬜ Arrears ≠ delinquency: partial payment doesn't create delinquency; grace → overdue automated; stacking arrears + aging buckets
- ⬜ Collection = zero wallet movement; margin on collection = collected − wholesale paid (report both — corrects "100% profit" defect)
- ⬜ Arrears dashboards: reseller sees own+descendants detail; upstream aggregates only
- **Done when:** WS-T4 + WS-T5 pass end-to-end; consecutive trust activations allowed with all risks visibly on the reseller.

### J5. Corrections & reversal (WS-REV-001…004, C-17) · ✅
- ⬜ Fix-first: wrong-package correction = package change with delta pricing (snapshot-based, prorated)
- ⬜ Full reversal ≤24h: linked opposite journals for every line; margin lines inside 2h pending cancel cleanly; beyond that → IOU; ONT returns only after physical confirmation (Phase 2 inventory linkage)
- ⬜ After 24h: correction documents + IOU only — never edits/deletes; admin write-off = special permission, last resort
- **Done when:** WS-T9 passes: reversal produces balanced opposite journals; second reversal attempt rejected; IOU auto-recovery demonstrated on next deposit.

### J6. Arrears management lifecycle (WS-ARR-001…006, C-23) · ✅
- ⬜ Write-off workflow: reseller-only, mandatory reason, journal Dr Bad-debt expense / Cr AR; invoice stays in history as written_off
- ⬜ Recovery flow: payment against written-off debt → Dr Cash / Cr Bad-debt recovery income, linked documents (WS-T13/WS-T14)
- ⬜ Aging reminders: dunning engine fires customer reminders at 30/60/90 buckets (communication only, never service action)
- ⬜ Re-registration indicator: neutral "has uncollected history" on phone/ID match, scoped visibility only (WS-T15)
- ⬜ Optional per-tenant arrears threshold → warning (never block) on trust activation confirm
- **Done when:** WS-T13/14/15 pass; write-off → recovery round-trip reconciles; reminder events fire exactly once per bucket per invoice.

### J7. Staff collections & cash handover (WS-CASH-001…007, C-24) · ✅
- ⬜ Collector stamp on every payment; staff-recorded cash → custody entry `pending_handover` (invoices covered, amount, staff, time)
- ⬜ Handover confirmation API + screen: full/partial amounts; staff self-confirm blocked (separation of duties)
- ⬜ Discrepancy items: recorded ≠ handed-over with reason; pending-handover aging list (today / 1–3 / 4+ days)
- ⬜ Reversed payments auto-adjust their custody entries; per-staff collected-vs-handed-over report; daily cash summary
- **Done when:** WS-T16 passes: 3 staff payments → handover flow with partial confirm + discrepancy; journals and invoice states identical throughout.

---

## STAGE K — Outputs, Reconciliation & the Money Gate (~6–8 sessions)

### K1. Receivables & collections · ✅
- ⬜ AR aging (current/30/60/90+), collections by method/cashier/branch/partner, due reports, balance summaries **derived from journals** (never stored balances)
- ⬜ Arrears management reports: write-off log (who/when/why/amount), bad-debt recovery report, arrears aging by partner hierarchy (C-23)
- **Done when:** aging buckets agree with the canonical outstanding calculation to the minor unit across 20k synthetic invoices; write-offs + recoveries reconcile to their journal lines.

### K2. Financial reports & dashboards (§14.6, C-15) · ✅
- ⬜ Trial balance, P&L (tenant/branch + comparison), balance sheet as-of, cash flow (method stated), wallet liability, revenue by package/branch/partner
- ⬜ Every metric: documented formula, drill-down to source journals, consistent as-of timestamp
- ⬜ Dashboard money trio: **collected / awaiting-collection / profit** (C-15 language, plain words in UI)
- **Done when:** every report reconciles to journals in an automated test; you can click any number down to its journal entries.

### K3. Reconciliation & hygiene jobs · ✅
- ⬜ Daily jobs: wallet liability vs journal sums, AR vs journals, receipt completeness (no orphaned money), void-sweep report, cash-drawer reconciliation per cashier
- ⬜ Exception queue + audited resolution
- **Done when:** a deliberately injected mismatch (test hook) appears in the exception queue and is resolvable with audit trail.

### K4. Money Gate — golden examples, concurrency, UAT · ✅
- ⬜ Golden billing examples pack (F-004 resolved in Addendum A §6): 13-day USD/PKR, month-end snap-back, trust collection, compound tax, inclusive tax, partial+trust, late-payment re-anchor — you sign each one off line by line
- ⬜ Concurrency suite: parallel wallet debits, parallel billing runs, replayed jobs — ten invariants hold under load (§30.2)
- ⬜ ADR-004 (double-entry, immutable documents) + ADR-008 (money, timezone, numbering, proration) written
- ⬜ **Gate review:** test report + money lifecycle demo (deposit → activate → trust → collect → IOU → reversal) → your approval
- **Done when:** master plan Phase 3 exit gate passes: *"All financial invariants pass under retries/concurrency; approved golden billing examples pass; business UAT signs off reports."* (Payment-sandbox clause deferred with C-08.)

---

## Checkpoints

| Demo point | After | You see |
|---|---|---|
| **CP-1** | Stage H | Golden journals: every Addendum A posting as a green test |
| **CP-2** | I3 | Billing run: 20k notices → invoices, zero duplicates, scheduler-kill survival |
| **CP-3** | J5 | Full money lifecycle demo incl. trust, IOU clawback, fix-first correction |
| **Gate** | K4 | Reports reconciling to journals + golden-example sign-off session |

**Explicit non-goals:** payment gateways, vendor billing/automation, commission settlements (Phase 5), RADIUS effects (activation events queue only), deferred-revenue accounting (C-15 chose cash-basis).

## Totals

| Stage | Sessions | Cumulative |
|---|---|---|
| H — Ledger Foundations | 8–10 | ~3 wks |
| I — Billing Engine | 12–14 | ~7.5 wks |
| J — Money Lifecycle | 14–16 | ~12.5 wks |
| K — Outputs & Gate | 6–8 | ~13 wks |

*(36–44 sessions ≈ the 7–9 week estimate with overlap.)*
