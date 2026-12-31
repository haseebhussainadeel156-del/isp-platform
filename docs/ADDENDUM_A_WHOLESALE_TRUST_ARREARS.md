# Addendum A — Prepaid Wholesale, Wallets, Trust Activation, and Arrears

**Part of:** Master Implementation Plan **v0.3.0**
**Date:** 2026-12-20
**Sources:** Supplied CRM plan v3.1 (F: drive, 3,328 lines, used as operational requirements source per decision C-xx); PLAN_COMPARISON_CRM_V3.md; Master plan §14–15, §24.
**Rule:** Where this addendum and master plan v0.2.0 conflict, this addendum prevails on wholesale-financial behavior; master plan prevails on architecture (ledger, outbox, tenancy, audit). Requirement IDs here are `WS-` prefixed.

---

## 1. Terminology Mapping

| Supplied plan term | Platform term (binding) |
|---|---|
| Superadmin | Platform operator |
| Admin / Branch Admin | ISP owner / branch manager (tenant-scoped) |
| Franchise / Dealer / Sub-Dealer | Partner types in one typed `partners` hierarchy (reseller tiers), not separate tables |
| Model A provisioning | A configuration profile of the general partner hierarchy: one-tier-down creation, immutable-at-rest lineage |
| Customer / Subscriber | Subscriber (account) + Service (billable/provisionable) |
| Wallet | Partner wallet (liability account per partner) |
| Delete Last Invoice | Activation reversal (controlled, time-boxed) |

## 2. Document Model — Correcting the Advance Invoice Defect

**WS-DOC-001 (P0):** The Day −7 advance renewal document (supplied `PENDING_RENEWAL`) MUST be modeled as a **renewal notice (pro forma)** — a distinct document type that creates NO ledger entries, NO receivable, and NO outstanding balance. It is an operational notification with a configurable lead time (default 7 days, tenant setting `advance_invoice_days`).

**WS-DOC-002 (P0):** An issued invoice (fiscal document posting AR + revenue) is created only when service is financially committed: a paid renewal or a trust activation. One service period MUST have at most one posted invoice (unique billing key: subscription + target period).

**WS-DOC-003 (P0):** Voiding: unused renewal notices (customer expired, no trust activation, no service rendered) are voided by the month-end sweep with zero ledger impact. **Issued documents are NEVER voided by the sweep**; corrections use credit notes/reversals (master plan §12.5, §14.1).

**Corrected state model (renewal notice):**

```text
planned → notified (Day −N) → converted_to_invoice (paid renewal | trust activation)
                            → voided (month-end sweep, no service rendered)
```

**Mapping from supplied statuses:**

| Supplied status | Platform equivalent |
|---|---|
| PENDING_RENEWAL | Renewal notice (pro forma, no ledger) |
| OPEN | Notice approaching/at due date, unpaid, service expired (notice state, not invoice) |
| ARREARS / OVERDUE | **Issued invoice** in arrears/overdue with `arising = trust_activation` |
| PAID / PARTIALLY_PAID | Issued invoice paid / partially paid |
| VOIDED | Notice voided (never an issued invoice) |
| WRITTEN_OFF | Issued invoice → bad-debt workflow (reseller-approved write-off with reason) |
| CANCELLED | Reversal/correction via compensating documents (admin) |

## 3. Trust Activation and Trust-Funded Arrears

**WS-TRUST-001 (P0):** Trust activation = reseller commits wholesale funds (wallet debit) and extends service without prior customer payment. It converts the open renewal notice into an issued invoice whose balance is trust-funded arrears.

**WS-TRUST-002 (P0):** Arrears definition: service rendered + unpaid. Payment state, service commitment, and delinquency are independent dimensions (fixes supplied defect §5.6). A partially paid invoice is not automatically delinquent; delinquency = trust-arising invoice past its grace period.

**WS-TRUST-003 (P0):** Collection of trust arrears creates **zero wallet movement** for the collecting reseller (wholesale was settled at trust time). Corrected economics: the collection recovers the reseller's funded wholesale cost plus margin; **gross margin on collection = collected − wholesale already paid**, not 100% profit (fixes supplied defect §5.3).

**WS-TRUST-004 (P1):** Unlimited consecutive trust activations are permitted at reseller discretion (ISP bears no risk — wholesale is prepaid per activation). Stacking arrears supported: multiple open arrears invoices per subscriber, tracked independently, with aging buckets 0–30/31–60/61–90/90+.

**WS-TRUST-005 (P1):** Reseller-selected payment allocation (no forced FIFO): a payment MUST be tagged to ≥1 invoice; allocations are reseller-chosen and immutable once saved; surplus auto-routes to customer account credit (a liability). Constraint: Σ allocations ≤ payment amount and ≤ invoice outstanding. Explicit allocation options (adopted from supplied plan, corrected): clear oldest first, clear a specific invoice, spread across several, **or fund a NEW activation with the collected cash while older arrears remain pending** (payment tagged to the new activation's invoice). A dedicated "Collect arrears" quick action on the subscriber profile pre-filters open arrears and pre-tags the payment flow; the receipt itemizes which periods were settled, amount per invoice, and remaining arrears balance.

**WS-TRUST-006 (P1):** Arrears dashboards scoped: reseller sees own+descendant arrears detail; upstream sees aggregates; cross-partner visibility denied (RLS-enforced).

## 3b. Arrears Management Lifecycle (decision C-23)

**WS-ARR-001 (P1):** Arrears lifecycle: `open → partially_collected → settled` **or** `open/partially_collected → written_off → recovered`. Every hop is a document + journal line — nothing is ever deleted; the written-off invoice remains in history with its reason.

**WS-ARR-002 (P1):** Write-off is a **reseller-only decision** (all arrears risk is the reseller's by design — WS-TRUST-004). Accounting treatment: reclassification, not deletion — Dr Bad-debt expense / Cr Accounts receivable, mandatory reason, fully audited. Wallets are untouched.

**WS-ARR-003 (P1):** Recovery after write-off: when a customer pays a written-off debt, a recovery document posts Dr Cash / Cr **Bad-debt recovery income**, linked to the original written-off invoice. The original write-off stays in history; profit reports stay honest (C-15). Wallets remain untouched (zero wholesale impact — the debt was already wholesale-settled).

**WS-ARR-004 (P1):** Aging-driven customer reminders: the dunning engine (§12.7 / I6) fires automated reminders at the 30/60/90-day buckets for open arrears. Reminders are communication only — service actions remain 100% reseller discretion (arrears never auto-suspend, never auto-block reactivation).

**WS-ARR-005 (P2):** Re-registration defaulter indicator: when a new-registration attempt matches a known phone/identity with uncollected history, the attempting reseller sees a neutral indicator ("has uncollected history") — never a block, never a shared blacklist, and detail visibility follows existing partner scope (WS-TRUST-006). Minimal privacy surface: indicator + which partner holds it, only to scope-authorized viewers.

**WS-ARR-006 (P2):** Optional per-tenant arrears threshold: when a trust activation would push a customer's total open arrears above the tenant-configured threshold, the UI shows a **warning** before confirm. Never a block — reseller discretion is unchanged (rejects supplied auto-blocking; preserves WS-TRUST-004).

**Acceptance additions:** WS-T13: write-off → journal shows bad-debt expense; original invoice visible as written_off with reason. WS-T14: recovery payment → recovery income line, wallet unchanged, both documents linked. WS-T15: re-registration with matching phone/ID shows indicator to scoped reseller only; unscoped users see nothing.

## 3c. Staff-Collected Payments & Cash Handover (decision C-24)

**WS-CASH-001 (P1):** Every payment records its collector (actor stamp: "collected by [staff]"). Staff-recorded payments mark the invoice **paid immediately** (C-15 — income counts at recording), issue the receipt, and post the journal. Custody is an operational matter and never delays or changes financial state.

**WS-CASH-002 (P1):** Custody tracking applies to **cash payments recorded by staff** only (bank-transfer entries settle directly to the bank). Each such payment creates a custody entry: amount, staff member, timestamp, invoices covered — state `pending_handover`.

**WS-CASH-003 (P1):** Handover confirmation: the parent reseller (or an above-scope user with the permission) counts the cash and confirms — full or partial amounts allowed. Confirmation changes **only** the custody record (`handed_over`); no journal, no invoice state, no wallet movement. Staff CANNOT confirm their own handover (separation of duties).

**WS-CASH-004 (P2):** Discrepancies: handed-over ≠ recorded → reseller records the difference with a reason; the item stays visible as an open discrepancy. No automatic penalties; the platform tracks, the reseller manages their people.

**WS-CASH-005 (P2):** Reports: per-staff collected-vs-handed-over, pending-handover aging (today / 1–3 days / 4+ days), daily cash summary per reseller/branch.

**WS-CASH-006 (P1):** Loss ownership: any shortfall between recorded and handed-over cash is **the reseller's risk** (each tier owns its people — consistent with WS-TRUST-004). Customer invoices remain paid regardless; ISP/platform books are unaffected.

**WS-CASH-007 (P2):** Payment corrections/reversals propagate to custody: a reversed staff payment adjusts or negates its custody entry automatically (no orphaned handover items).

**Acceptance addition:** WS-T16: staff records 3 cash payments → 3 pending-handover items; reseller confirms 2 in full + 1 partial → discrepancy item appears for the remainder; journals and invoice states identical throughout; staff cannot self-confirm.

## 4. Wallet and Ledger Journal Mapping (Corrected)

All postings obey master plan §14 (double-entry, minor units, immutable, correlated). Entity-aware: journals record which legal entity holds the cash (fixes supplied defect §5.2).

| Event | Debit | Credit |
|---|---|---|
| Partner cash deposit (1:1, **Franchise only — Strict Cascade**) | Cash/Bank (ISP holds funds) | Franchise wallet liability |
| Downstream wallet funding (direct parent → direct child only) | Partner wallet liability (sender) | Partner wallet liability (receiver) |
| Upward wallet withdrawal (child → direct parent) | Partner wallet liability (child) | Partner wallet liability (parent) |
| Franchise settlement payout (Franchise → ISP) | Franchise wallet liability | Cash/Bank |
| Admin credit (loan, **Franchise only**) | Partner loan receivable | Franchise wallet liability |
| Admin promotional credit (**Franchise only**) | Promotions expense | Franchise wallet liability |
| Trust/paid activation: wholesale | Partner wallet liability (activating reseller) | Wholesale revenue (ISP) |
| Margin credit to upstream tier | Wholesale revenue (ISP) | Partner wallet liability (upstream partner) |
| Arrears collection (reseller-collected cash) | Reseller collections receivable/settlement | Trust arrears recovery (contra) — **no wallet movement** |
| Settlement payout to partner | Partner wallet liability | Cash/Bank |
| Activation reversal (within window) | Linked opposite journal per line | — |

**WS-WAL-001 (P0):** Net wholesale revenue per activation = top-of-chain (franchise-level) negotiated rate − upstream margin payouts; base cost remains an ISP cost account. Reconciliation invariant: per activation, `customer_receivable` and the wholesale wallet flows are recorded on separate layers; customer-facing amounts NEVER derive from `wholesale_amount` (fixes supplied §5.2's conflated "ISP revenue").

**WS-WAL-002 (P0):** Wallet balance = SUM(its liability journal lines). Holds/reserves support pending settlements. Overdraft only via explicit partner-credit journal (never injected silently — rejects supplied "infinite admin wallet" and unbacked credit, §5.4).

**WS-WAL-003 (P0):** Concurrency: durable idempotency keys + unique posting keys per source event; wallets locked in deterministic ascending-ID order inside one transaction; **cooldowns/debounce are UX only, never correctness mechanisms** (fixes supplied §5.17).

**WS-WAL-004 (P0):** RADIUS/network provisioning is NEVER called inside the wallet/ledger transaction (fixes supplied §5.16/§5.22 pseudocode). Wallet commit → outbox event → network worker → observed-state confirmation (master plan §16.9/§24.6).

## 5. Wholesale Rate Cascade (Corrected)

**WS-RATE-001 (P0):** Negotiated rates are per (partner, package) versioned assignments carrying BOTH the negotiated wholesale AND an optional reseller-level retail price (decision C-19), validated at save time: `downstream_rate ≥ upstream_rate ≥ base_cost` along the whole chain; violations rejected.

**WS-RATE-002 (P0):** Margin formula: **upstream margin = direct downstream child's negotiated rate − recipient's own rate** (fixes supplied §5.1 pseudocode which used parent's rate). Rates are read from an immutable **hierarchy + rate snapshot** attached to each activation, not from live assignments.

**WS-RATE-003 (P1):** Rate history: effective-dated versions; existing subscribers are grandfathered at their contracted rate until migration or next renewal per tenant policy (must be a single explicit setting, fixing supplied §5.20/§6.4 inconsistency).

**WS-RATE-004 (P1):** Margin credits to upstream wallets are **pending (non-spendable, non-withdrawable) for 2 hours** (decision C-17). Reversals inside the pending window cancel the pending credit cleanly. After the window, reversal creates a controlled negative clawback (IOU) balance on the recipient wallet — permitted only for corrections, capped by tenant policy, auto-repaid from the next margin earnings or deposit, with withdrawals blocked while an IOU is outstanding — never a silent failed reversal (fixes supplied §5.18).

## 5b. Per-Customer Retail Prices (decision C-19)

**WS-PRICE-001 (P0):** Retail price resolution is three-layered (decision C-19): customer agreed price → reseller-level assigned retail (set on the package assignment) → package standard retail. The activation UI suggests the reseller's assigned retail; the reseller MAY override per customer. Retail price is stored per customer per package (customer price agreement with effective dating). Customers on the same package MAY pay different prices — higher or lower.

**WS-PRICE-002 (P0):** Floor rule: a customer's price MUST NOT go below the selling reseller's own negotiated wholesale for that package; below-cost requires an admin override with reason and audit. Currency step rules (WS-CAL-004/006) apply to stored prices.

**WS-PRICE-003 (P0):** Upstream economics are INDEPENDENT of retail variation: wallet deduction, upstream margin shares, and the ISP keep-amount depend only on wholesale rates and the rate snapshot. Retail variation changes only the seller's profit (`customer price − reseller wholesale`).

**WS-PRICE-004 (P1):** The agreed price persists across renewals until explicitly changed by the seller (or admin); renewal notices/invoices use the stored customer price, not a re-derived package standard. Every set/change is audited with actor, timestamp, old, and new values. Customer agreements are visible to the seller and upstream in scope, never to unrelated partners.

## 6. Rolling Cycle, Late Payment, and Snap-Back

**WS-CAL-001 (P0):** Rolling billing: each subscription anchors to its own activation date. Monthly renewal targets `billing_anchor_day` in the next month; month-end overflow caps at the last day of the shorter month and **snaps back** to the anchor on the following renewal (Jan 31 → Feb 28 → Mar 31). Custom-N-days periods suspend the anchor; returning to a monthly package re-anchors at the renewal date.

**WS-CAL-002 (P0):** Late payment (service-level rule): paying an expired subscription starts a new period from the payment/trust date and may reset the anchor. **The historical renewal notice is superseded (not edited); any issued document is corrected only via credit/adjustment workflow** (fixes supplied §5.9 which rewrote issued periods).

**WS-CAL-003 (P0):** Fixed-30 proration produces recurring decimals: rounding mode = half-up on line totals, in minor units, computed once at document creation; wholesale proration rounds identically. Golden examples are acceptance tests (fixes supplied §5.12).

**WS-CAL-004 (P1):** Multiple-of-10 pricing is a **tenant/currency configuration** (`enforce_multiple_of_10`), enforced at application layer only; no unconditional DB constraint (fixes supplied §5.11).

**WS-CAL-006 (P0, decision C-18):** Custom activations accept ANY day count (1–365) using `monthly × days ÷ 30`.
- Reseller wallet deduction: ALWAYS exact to the currency's smallest minor unit (cents for USD/EUR/GBP; whole unit where `currency_decimals = 0`) — never friendly-rounded.
- Customer amount suggestion: exact-to-minor-unit in decimal currencies (e.g., $29.89 preserved); in step-enforcing currencies, rounded to the tenant price step (default 10) as a SUGGESTION the reseller may adjust manually, floor = his own prorated wholesale cost.
- Upstream margin shares: same formula, rounded once per line; the ISP keep-amount is derived as `wallet_deduction − Σ(margin shares)` so every activation reconciles exactly regardless of day count.
- Expiry: `activation instant + N days`. Anchor behavior per WS-CAL-001.
- Acceptance: golden examples MUST include day counts such as 13 in both a decimal currency and a step-enforcing currency.

**WS-CAL-005 (P1):** Revenue forecast (active subscriptions expiring in 30 days × suggested retail) is analytical only — never a document, never debt (fixes supplied phantom-invoice history).

## 7. Activation Reversal ("Delete Last Invoice", Corrected)

**WS-REV-001 (P1):** Fix-first rule (C-17): for a wrong-package activation, the primary correction is a package change with delta pricing (wholesale and margin differences computed from the rate snapshot, prorated by remaining days). Full reversal is offered for accidental/duplicate activations.

**WS-REV-002 (P1):** Activation reversal is a controlled admin operation, permitted within a configurable window (default 24 h), producing: linked opposite journals for wholesale + all margin lines (from the snapshot; upstream margin lines inside their 2 h pending window cancel cleanly, otherwise via WS-RATE-004 IOU), notice/invoice cancellation per §2 rules, service state revert, RADIUS removal via outbox (not inline), ONT stock action only after physical-return confirmation.

**WS-REV-003 (P2):** If the reversal window expired, corrections use correction documents + IOU (never edits/deletes); after financial-period lock, corrections go through an open-period adjustment (master plan §14.4). Admin write-off (ISP absorbs loss) requires a dedicated permission and is last resort.

**WS-REV-004 (P1):** Customer deletion: soft-delete preserving financial history; unapplied customer credit is a liability — refund or approved write-off required, never silent forfeiture (fixes supplied §5.15). Direct staff sales (no wallet) still require full invoice/revenue posting (fixes supplied §5.19).

## 8. ONT/Equipment Ownership

**WS-EQ-001 (P1):** ONT modes: `customer_own` (reference only, no stock impact), `sold_to_customer` (stock → sold; revenue + COGS lines), `provided_by_isp` (stock → deployed; recovery prompt on termination: recovered → return to stock with movement record; unrecovered → write-off with reason). Sold equipment never auto-returns to stock without physical confirmation (fixes supplied §5.21).

## 9. Tax Engine (decision C-20)

**WS-TAX-001 (P0):** Tax configuration is per-tenant, blank by default (no presets). Tenant defines components: name, rate (%), type (inclusive / exclusive), priority order, applicability (recurring / one-time / fees), rounding mode (half-up / half-even / truncate at minor unit), registration number. Customer-level exemption flag with reason stored on subscriber.

**WS-TAX-002 (P0):** Tax is calculated **once** at invoice creation from the frozen tenant config snapshot. Historical invoices are immutable; later config changes do not affect past documents.

**WS-TAX-003 (P0):** Compound vs non-compound is a per-tenant toggle implemented via component priority:
- Non-compound (default): each component applies on the net subtotal independently.
- Compound: higher-priority components apply first; subsequent components apply on the running subtotal (net + prior taxes).
The engine uses the same priority field for both behaviors.

**WS-TAX-004 (P0):** Inclusive vs exclusive per component:
- Exclusive: `tax = net × rate%` → `total = net + tax`
- Inclusive: `net = total ÷ (1 + Σ effective rates)` → `tax = total − net` (split proportionally by rate, then rounded)
Invoice stores `net_amount`, `tax_amount`, `tax_rate_snapshot`, `tax_mode` for reproducibility.

**WS-TAX-005 (P0):** Advance renewal notices (Day −7) carry **zero tax and no ledger entries** (pro forma, per WS-DOC-001). Issued invoices (paid renewal, trust activation) include tax per the frozen config. Credit notes reverse exact original tax lines. One-time charges and fees follow their configured applicability.

**WS-TAX-006 (P1):** Tax collected is a **liability** in the ISP's ledger (account `2200 Tax payable`), never the reseller's. Reseller collects the full invoice total (incl. tax) from the customer; his profit = collected − his wholesale. The ISP's ledger separates tax liability from revenue.

## 10. Parent-Bounded RBAC with Explicit Relogin (decision C-21)

**WS-RBAC-001 (P0):** Effective permission = `granted_set ∩ parent_effective`. The `granted_set` comes from either a role template (Owner, BranchMgr, Finance, Cashier, Sales, NetAdmin, Support, Technician, Auditor) or a custom hand-picked selection. The `parent_effective` is the direct creator's effective set (recursive to Platform Owner). Platform Owner has no parent; ceiling = active tenant context.

**WS-RBAC-002 (P0):** Dynamic revocation: if `parent_effective` shrinks, all descendants' effective sets shrink **immediately** — next authorization check returns 403. No relogin required to *lose* access.

**WS-RBAC-003 (P0):** Elevation requires relogin: if `parent_effective` grows, or an admin adds a permission to a child's `granted_set`, the affected user(s) must **relogin (or silent token refresh)** to receive a new JWT with the updated effective set. UI shows a toast: "Permission updated — ask the user to log out and back in."

**WS-RBAC-004 (P1):** JWT carries the computed effective set at login. Authorization guard re-checks DB on every request for denial (loss is instant), but relies on JWT for allowance (gain needs fresh token). Relogin is explicit — no forced logout, no silent background refresh.

## 11. Legacy Migration from Zal Pro (decision C-10)

**WS-MIG-001 (P0):** Legacy import bypasses wallet deductions and margin distribution (wholesale already settled in the legacy system). Preserve exact `current_expiry_date`; derive anchor day from the actual expiry (never a universal −30 days, fixing supplied §5.24).

**WS-MIG-002 (P0):** Opening arrears import as a dedicated document type (`legacy_arrears`) with approved opening journals; collected later with zero wallet impact. Legacy debt does NOT enter the trust-arrears workflow.

**WS-MIG-003 (P0):** Pre-seed FreeRADIUS credentials (encrypted transport/at rest) before NAS repoint for zero-downtime cutover; dry-run validates PPPoE username collisions (global, case-insensitive, partial unique index), duplicate static IPs, and missing references (master plan §32).

## 10. RADIUS Behaviors Adopted (corrected)

- **WS-RAD-001 (P1):** Suspension/expiry ALWAYS pairs authorization removal with an immediate Disconnect (PoD) via the network worker; both logged with trigger reason.
- **WS-RAD-002 (P1):** Downgrade = immediate disconnect (no live CoA); upgrade = CoA attempt (timeout-bounded) → disconnect fallback; all attempts logged.
- **WS-RAD-003 (P1):** Stale-session clearing on successful reauth and NAS-reboot sweeps are implemented as **observations** on the session record (late Stop packets still reconcile); they do not fabricate immutable history (fixes supplied §6.4 falsified-history risk).
- **WS-RAD-004 (P2):** radacct monthly partitioning with retention policy; partition drop only after aggregate retention satisfied.

## 11. Model A Provisioning Profile

**WS-PRO-001 (P1):** Launch partner model uses Model A: Branch Admin → Franchise → Dealer → Sub-Dealer; one-tier-down creation enforced; lineage immutable to resellers; admin-managed downline migration with pricing validation gate on reassignment; all tiers may own direct subscribers. Implemented as configuration of the master plan's typed partner hierarchy (§9.5), not bespoke tables.

## 12. Acceptance Test Vectors (extend master plan §30)

| ID | Given/When/Then (abbreviated) |
|---|---|
| WS-T1 | Sub-Dealer C activates at $28 (chain $15/$18/$24): C wallet −$28.00; Dealer +$4.00; Franchise +$6.00; wholesale revenue net $18.00; **snapshot stored**; no RADIUS call inside the DB transaction |
| WS-T2 | Day −7 job runs twice: exactly one renewal notice per subscription+period (unique key) |
| WS-T3 | Notice voided at month-end: no ledger rows ever existed; log entry written |
| WS-T4 | Trust activation: wallet −wholesale; invoice issued (arrears); service stays up; PoD not sent; grace → overdue transition automated |
| WS-T5 | Arrears collected: wallet unchanged; receipt shows per-invoice allocation; margin on collection = collected − wholesale paid |
| WS-T6 | Partial payment then trust: full wholesale deducted at trust; invoice = issued with partial allocation |
| WS-T7 | Concurrent double-activation on same wallet: second blocked; no negative balance; deterministic lock order (no deadlock) |
| WS-T8 | Duplicate webhook/job replay: zero duplicate postings (idempotency keys) |
| WS-T9 | Reversal within window reverses every journal line via linked opposite journal; ONT returns only after physical confirmation |
| WS-T10 | Anchor 31: Jan 31 → Feb 28 → Mar 31 (snap-back verified); late payment on Feb 20 → new period Feb 20–Mar 20, anchor 20 |
| WS-T11 | Legacy import: zero wallet movements; expiry preserved exactly; opening arrears as legacy document; radcheck pre-seeded |
| WS-T12 | RLS: reseller cannot read another partner's arrears; upstream sees aggregate only |

## 13. Rejected from the Supplied Plan (do not implement)

1. Infinite admin wallets / unbacked wallet credit (§5.4)
2. "100% of arrears collection is profit" (§5.3)
3. Unconditional `customer_amount % 10 = 0` DB constraint (§5.11)
4. Rewriting issued invoice periods on late payment (§5.9)
5. Hard-delete financial correction (§5.15)
6. Automatic forfeiture of customer credit (§5.15)
7. Automatic ONT stock return without physical confirmation (§5.21)
8. Synchronous RADIUS inside financial transactions (§5.16)
9. Cooldowns as idempotency substitute (§5.17)
10. Ledger-stored advance invoices with outstanding amounts (§5.5)

## 14. Phase Mapping

| Addendum area | Delivery phase (master plan §33) |
|---|---|
| Wallets, deposits, transfers, journals | Phase 3 (financial core) |
| Renewal notices, trust activation, arrears, allocation | Phase 3–4 (billing + auto-renewal) |
| Rate cascade, hierarchy snapshots, Model A | Phase 5 (partner expansion) |
| Reversal/clawback, ONT ownership, equipment | Phase 5–6 |
| Legacy Zal Pro migration per WS-MIG | Phase 7 (migration tooling) with Phase 0 schema discovery |
| Rejected list | Never implemented |

**End of Addendum A**
