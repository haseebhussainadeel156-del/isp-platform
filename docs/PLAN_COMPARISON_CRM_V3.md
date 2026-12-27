# Comparison Report — Supplied CRM Development Plan v3.1 vs Master Implementation Plan v0.2.0

**Comparison date:** 2026-12-16  
**Supplied document:** `F:\CRM Development plan\crm_development_plan_v3.md`  
**Current document:** `C:\Users\hasee\isp-crm-platform\docs\MASTER_IMPLEMENTATION_PLAN.md`  
**Comparison method:** semantic requirement coverage, business-rule alignment, engineering safety, and conflict analysis—not text similarity.

---

## 1. Executive Assessment

The two documents are strongly aligned in product domain but are not interchangeable.

The supplied plan is especially detailed in **prepaid wholesale-reseller operations**: activation-anchored renewals, negotiated per-reseller wholesale rates, multi-tier margin distribution, trust activation, arrears, payment-allocation discretion, wallet funding, and ONT ownership behavior.

The current master plan is stronger in **overall product breadth and production architecture**: postpaid and additional billing models, commission economics, double-entry accounting, revenue recognition, payment-provider reconciliation, network failure handling, security/audit, SaaS and self-hosted delivery, TypeScript/Rust responsibilities, migration, testing, and deployment.

The correct approach is to **keep the current master plan as the architectural baseline and selectively incorporate the supplied plan's operational workflows after correcting their financial and transaction semantics**. Importing its schema, invoice state machine, or transaction pseudocode directly would introduce accounting and reliability defects.

## 2. Meaning of the Scores

Two different questions are reported separately:

1. **Coverage:** how much of a supplied-plan concept is represented explicitly or more strongly in the current plan.
2. **Alignment:** whether the documents would lead to the same implementation if followed literally.

High domain coverage does not imply behavioral equivalence. For example, both documents discuss advance invoices and wallets, but their accounting treatment can conflict. Scores are informed estimates, not automated measurements or claims of implementation completeness.

## 3. Overall Match Estimate

### Headline result

| Comparison perspective | Estimated match |
|---|---:|
| General ISP product/module intent | **80–85%** |
| ISP financial/business concepts | **79%** |
| Nonfinancial product and engineering requirements, including stack, delivery, and operations | **65–70%** |
| **Weighted overall conceptual coverage** | **approximately 72%** |
| Literal behavioral/implementation alignment | **approximately 50–60%** |

The weighted overall estimate uses 40% weight for the financial/business model and 60% for nonfinancial product and engineering requirements. It is a structured expert estimate, not a mathematical measure of completeness.

The lower literal-alignment estimate reflects direct conflicts: Laravel versus NestJS/Next.js/Rust, wholesale-only versus selectable wholesale/commission, rigid hierarchy versus generalized partner scopes, synchronous network calls versus outbox provisioning, and incompatible invoice/arrears semantics.

### Nonfinancial and engineering coverage detail

| Category | Coverage of supplied requirements in current plan | Assessment |
|---|---:|---|
| Product/module coverage | 80–85% | Broad equivalence; HRM/payroll, Zabbix, and WhatsApp are notable differences |
| Multi-tenancy and branches | 70–75% | Same goal, different membership and platform-admin semantics |
| Roles and RBAC | 70–75% | Current RBAC is richer; exact Model A delegation is absent |
| Subscriber CRM/service lifecycle | 80–85% | Current normalization is stronger; specialized supplied workflows need harvesting |
| Packages and policies | 75–80% | Strong overlap; pricing, grandfathering, and discounts differ |
| RADIUS/MikroTik/network | 75–80% | Current failure handling is stronger; exact supplied behaviors need decisions |
| OLT/ONU/FTTH | 80–85% | Current design is more complete but intentionally scheduled later |
| Inventory and field service | 85–90% | Current design is broader; exact ONT lifecycle is under-specified |
| Tickets, portals, communications | 85–90% | Current plan substantially exceeds supplied scope |
| API and integrations | 75–80% | Current framework is stronger; named supplied adapters are not all committed |
| Technology-stack alignment | 30–40% | PostgreSQL/Redis/FreeRADIUS align; backend and frontend directly conflict |
| SaaS/self-hosted vendor model | 5–10% | Almost entirely additional in current plan |
| Audit logging | 65–75% | Supplied basic logs are useful; current audit architecture is much stronger |
| Security/privacy | 60–70% | Current design is broader and safer |
| Data architecture | 60–70% | Shared PostgreSQL/RLS concepts, major schema/type differences |
| Testing | 75–85% | Current test coverage is broader; supplied domain test vectors are valuable |
| Deployment/operations | 50–60% | Current plan is much more complete |
| Migration/cutover | 60–70% | Current process is stronger; supplied legacy scenario adds useful detail |
| Implementation phases/delivery | 0–10% | Current phased delivery model is almost entirely additional |

**Important:** design coverage does not mean first-release commitment. The current plan deliberately schedules FTTH, advanced partner functions, vouchers, public API hardening, and some inventory/field features in later phases.

## 4. Financial and ISP Business-Model Comparison

### 4.1 Coverage by financial subdomain

| Financial subdomain | Coverage | Assessment |
|---|---:|---|
| Prepaid/postpaid customer models | 70% | Current plan adds postpaid, but supplied trust-activation mechanics are not yet specified |
| Rolling/fixed billing and proration | 75% | Both cover rolling/fixed durations; exact snap-back and late-payment rules differ or remain open |
| Advance renewal invoices | 50% | Current billing engine exists, but supplied Day −7 zero-impact document and month-end void flow are absent |
| Trust, arrears, grace, and collections | 50% | General credit/dunning exists; reseller-funded trust debt and stacking semantics are absent |
| Wallets and funding | 80% | Current liability/holds/concurrency model is stronger; exact downstream margin-credit workflow is missing |
| Wholesale versus commission | 100% | Current plan explicitly supports both on versioned agreements |
| Negotiated multi-tier wholesale margins | 65% | Price lists exist; exact spread cascade and monotonic chain validation are not yet specified |
| Partner and customer credit | 65% | Categories exist, but supplied partner-loan issuance/clearing/aging detail is more specific |
| Payments and invoice allocations | 85% | Current integrity is stronger; explicit non-FIFO user selection and surplus workflow need adoption |
| Revenue recognition | 70% | Current framework is safer and broader, but final policy remains a stakeholder/accountant decision |
| Double-entry ledger and fiscal close | 100% | Current plan is substantially more complete |
| Tax and fees | 80% | Current model is broader; inclusive/exclusive jurisdiction rules remain open |
| Refunds, reversals, and cancellation | 80% | Current immutable compensating-entry model is safer; supplied activation-undo workflow needs redesign |
| ONT/equipment finance and inventory | 70% | Current inventory architecture is broader; supplied ownership modes and return behavior are more specific |
| Expenses and profit | 90% | Current reports and allocation policy are stronger; supplied reseller margin examples are useful |
| Reconciliation and financial migration | 100% | Current plan is substantially more complete |
| Financial audit and controls | 100% | Current plan is substantially more complete |
| Money, currency, and rounding | 90% | Exact-money goal matches; current minor-unit/rounding model is more robust |

**Equal-weight financial coverage estimate: 1,420 / 1,800 = 78.9%, rounded to 79%.**

This does not mean only 21% of financial work remains. The missing items include transaction-critical workflows that require careful accounting and acceptance tests.

### 4.2 Strong matches

- Prepaid service and wallet-funded wholesale activation.
- Separate wholesale cost and subscriber retail amount.
- Negotiated per-partner package pricing.
- Multi-level partner ownership and economics.
- Wallet top-ups, deductions, transfers, statements, and concurrency controls.
- Customer payments allocated across multiple invoices.
- Overpayment/customer-credit concepts.
- Rolling service periods, fixed-day packages, and proration.
- RADIUS-backed service activation and suspension.
- Inventory/ONT linkage and one-time charges.
- Reversal, audit, expense, and profit-reporting requirements.

### 4.3 Supplied workflows worth incorporating

1. **Configurable advance renewal document:** generate a configurable number of days before expiry, with zero wallet movement.
2. **Pro forma renewal notice:** distinguish an unposted operational renewal notice from a fiscal invoice that creates a receivable.
3. **Unused-advance cancellation:** cancel or supersede uncommitted renewal notices without creating phantom debt.
4. **Manual trust activation:** partner commits wholesale funds and activates service before collecting retail payment.
5. **Trust-funded arrears:** preserve trust commitment independently from payment state, partial payment, and delinquency.
6. **Stacking arrears and aging:** support multiple trusted periods, controlled write-off, and subsequent recovery.
7. **Zero additional wholesale on arrears collection:** collecting an already wholesale-settled debt does not deduct/credit wholesale again.
8. **User-selected non-FIFO allocation:** authorized collectors choose invoices and see the exact receipt/allocation result.
9. **Rolling-anchor month-end snap-back:** define January 31 → February 28/29 → March 31 behavior explicitly.
10. **Negotiated wholesale spread cascade:** credit each upstream recipient the direct downstream rate minus the recipient's rate.
11. **Nonnegative negotiated-chain validation:** downstream wholesale ≥ direct upstream wholesale ≥ applicable base floor.
12. **Partner credit ledger:** issuance, clearing, revocation, limits, and aging—accounted separately from cash top-ups.
13. **ONT ownership modes:** customer-owned, sold, and ISP-provided equipment with physical-return confirmation.
14. **Expiring-subscriber revenue forecast:** analytical forecast kept separate from recognized revenue.

### 4.4 Important current-only financial capabilities

- Full postpaid and hybrid subscriber charging.
- Fixed-calendar, weekly, yearly, and custom cycles.
- Explicit commission model with triggers, bases, caps, settlements, and clawbacks.
- Full chart of accounts, journals, fiscal close, and financial statements.
- Deferred-revenue support.
- Payment intents, signed webhooks, provider deduplication, refunds, chargebacks, and settlement reconciliation.
- Supplier bills and procurement accounting.
- Versioned tax/fee rules and invoice tax snapshots.
- Effective-dated package, agreement, price, and hierarchy snapshots.
- Wallet holds, pending balances, and explicitly accounted credit/overdrafts.
- Transactional outbox/inbox and safe asynchronous provisioning.
- Comprehensive financial migration and reconciliation.
- Phased SaaS/self-hosted software-vendor commercial model.

### 4.5 Material financial conflicts requiring decisions

| Topic | Supplied plan | Current plan | Recommended resolution |
|---|---|---|---|
| Advance invoice | Operational zero-debt document but stored with outstanding amount | Issued invoice posts ledger entries | Introduce pro forma/renewal-notice type; post only when policy creates a real fiscal transaction |
| Arrears | Only trust activation creates arrears | Any overdue issued invoice can be delinquent | Separate trust-funded arrears from ordinary invoice delinquency |
| “Hybrid” | Same partner is retailer and wholesaler | Wholesale plus commission compensation | Use “hybrid resale role” versus “hybrid compensation model” |
| Late payment | Existing invoice service period may be rewritten | Issued documents are immutable | Preserve documents; use approved replacement/credit/adjustment workflow |
| Revenue | Recognized at service commitment | Supports deferred recognition | Choose accountant-approved policy and retain invoiced/collected/recognized distinctions |
| Wallet credit | Credit can be injected as wallet money | Credit/overdraft requires explicit accounting | Separate cash top-up, loan, promotional credit, and overdraft journals |
| Corrections | “Delete Last Invoice” reverses activation | Compensating records preserve history | Implement controlled activation reversal plus credit/refund/tax/inventory workflows |
| Network atomicity | RADIUS called inside financial transaction | Financial commit and network provisioning separated | Retain current outbox and desired/observed-state architecture |

## 5. Critical Defects in the Supplied Plan

These are not merely stylistic differences. They must be corrected before adopting its implementation details.

### 5.1 Margin-cascade pseudocode disagrees with its own examples

The prose correctly defines upstream margin as downstream negotiated wholesale minus the current recipient's wholesale. The pseudocode around supplied lines 709–713 instead uses the current upstream rate minus its parent rate. In the $18/$24/$28 example, the Dealer should receive $4, but the shown loop can calculate $6. The implementation must use the **direct downstream child's rate − current recipient's rate**, with an explicit hierarchy snapshot.

### 5.2 ISP revenue has incompatible definitions

Different sections imply that ISP revenue is the Franchise wholesale ($18), activating reseller wholesale ($28), or base cost ($15). These are not interchangeable. Wholesale revenue, upstream cost, partner margin, and reseller retail revenue must be separated by legal entity and journal mapping.

### 5.3 “100% of arrears collection is profit” is incorrect

If the customer pays $40 and the reseller previously paid $18 wholesale, the collection includes recovery of the $18 funded cost; economic gross margin is $22, not $40. “Wallet unchanged on collection” is valid; “100% profit” is not.

### 5.4 Admin credit and infinite wallets can create unbacked value

A repayable/admin loan credited to a wallet is not the same as receiving cash. It needs a corresponding partner-loan receivable, overdraft, promotional expense, correction, equity, or other explicit debit. Infinite administrative wallets obscure source-of-funds accounting and should not be adopted.

### 5.5 Advance documents still behave like receivables

The supplied plan says advance renewals create no debt while also storing a full outstanding amount in the invoice ledger and leaving documents open after expiry. A pro forma/operational document must be distinct from a posted receivable.

### 5.6 Partial payment corrupts the trust-only arrears model

The supplied schema treats all partially paid invoices as arrears even though partial payment is also allowed before trust activation. It can also prevent partially paid trusted invoices from entering the later overdue job. Payment state, service commitment, and delinquency must be independent.

### 5.7 Arrears SQL does not reconcile

The total arrears formula omits one-time amounts, while aging buckets omit one-time amounts and account-credit application. Totals and aging buckets can therefore disagree. The canonical outstanding calculation must be shared and constrained.

### 5.8 New-activation invoice behavior is contradictory

Different sections say no advance invoice exists for a new activation, then reference or create a `PENDING_RENEWAL` activation invoice. First-cycle and renewal documents need separate types and rules.

### 5.9 Late payment rewrites issued service periods

Changing the original invoice's period to the late-payment period can silently alter a commercial/tax document. Pro forma documents may be superseded; issued documents require controlled adjustment.

### 5.10 Billing lacks a database period-uniqueness guarantee

An application-level `IF NOT EXISTS` check cannot prevent concurrent duplicate invoices. A unique subscription/service + target-period billing key is required.

### 5.11 Multiple-of-10 rules conflict with DDL

The business rules allow values such as $15 for major currencies, while the invoice DDL unconditionally requires `customer_amount % 10 = 0`. Such pricing steps should be tenant/currency configuration, not an unconditional database rule.

### 5.12 “No rounding errors” is incompatible with fixed-30 proration

Dividing by 30 commonly produces recurring decimals. Rounding mode, calculation stage, precision, and residual treatment are mandatory.

### 5.13 Tax handling is incomplete

Tax appears to be calculated only on the customer amount, with one-time charges added afterward. Equipment/installation tax, multiple components, exemptions, inclusive extraction, reseller liability, refunds, and write-offs need explicit treatment.

### 5.14 Payment-allocation invariants are not enforced by the shown schema

The design needs transactional guarantees for allocation ≤ payment, allocation ≤ outstanding, same tenant/customer/owner relationships, exact surplus credit, and concurrent-payment safety. Durable idempotency keys are also required.

### 5.15 Customer credit cannot simply disappear on deletion

Unapplied customer funds are liabilities. Deletion must not forfeit them without a refund, valid charge, approved write-off, or other lawful accounting treatment.

### 5.16 RADIUS must not run inside the wallet/ledger transaction

A synchronous external call while holding financial row locks creates long contention and a dual-write failure: one side can succeed while the other rolls back. Use the current outbox and observed-state reconciliation model.

### 5.17 Cooldowns are not financial idempotency

Button debounce and same-amount cooldowns can block legitimate transfers yet still fail after timeouts/restarts. Durable idempotency and unique source-event posting keys are mandatory. Wallet-lock ordering must also be deterministic to avoid deadlocks.

### 5.18 Whole-chain reversal can fail after margins are spent

Nonnegative upstream wallets may already have transferred or withdrawn margin credits. Reversal needs holds/reserves, controlled negative clawback balances, or downstream recovery policy.

### 5.19 Direct staff sales need accounting too

“No reseller wallet deduction” does not mean “no financial posting.” Direct company sales still need invoice, payment, tax, revenue/deferred revenue, and cost entries.

### 5.20 Negotiated-rate history is contradictory and under-modeled

Grandfathering rules differ across sections, and the shown active/uniqueness approach does not provide adequate effective-dated rate history. Transactions need immutable agreement/rate/hierarchy snapshots.

### 5.21 ONT stock return can create fictitious inventory

A sold/deployed ONT must not automatically return to stock without physical recovery and corresponding revenue/COGS/refund treatment. Installation and equipment charges need separate authoritative invoice lines to avoid duplicate revenue.

### 5.22 Financial scoping and currency snapshots are incomplete

The supplied narrative says every operational table has tenant + branch scope, but core financial DDL often shows only tenant. Financial rows also need immutable currency, timezone-aware timestamps, and same-tenant relationship constraints.

### 5.23 Generic old/new audit snapshots can leak secrets

Field-level redaction is required before storing arbitrary old/new values, especially for subscriber authentication, NAS, router, gateway, and API credentials.

### 5.24 Legacy arrears need opening-balance treatment

Legacy debt should not be forced into the normal trust-only workflow or derive activation dates using a universal 30-day subtraction. Use dedicated migration document types and approved opening journals.

## 6. Technical and Product Comparison

### 6.1 Strong nonfinancial matches

- Multi-tenant ISP and branch operations with application and database scoping.
- Reseller/partner hierarchy, RBAC, staff, and subscriber ownership.
- Subscriber profiles, PPPoE/Hotspot/static-IP service, activation, renewal, and expiry.
- Master packages, quotas, FUP, bandwidth/burst policies, and partner-specific prices.
- FreeRADIUS, NAS, CoA/Disconnect, sessions, IP pools, and MikroTik operations.
- OLT/ONU/ONT provisioning and serial tracking.
- Inventory, expenses, support tickets, self-service, and reports.
- PostgreSQL, Redis, FreeRADIUS, backups, monitoring, and automated testing objectives.

### 6.2 Major architectural differences

| Area | Supplied plan | Current plan | Assessment |
|---|---|---|---|
| Backend/frontend | Laravel/PHP, Blade, Livewire, Alpine | NestJS business core, Rust network services, Next.js | Direct conflict; current confirmed stack remains authoritative |
| Hierarchy | Fixed Franchise → Dealer → Sub-Dealer Model A | General typed partner hierarchy and scoped memberships | Exact Model A must be accepted explicitly if required |
| User scope | Staff/admin assigned to one tenant/branch | Multi-membership possible with one active validated context | Current model is more flexible; exact restriction is a business choice |
| Platform admin | Global broad Superadmin | Controlled platform support plus tenant-restricted ISP owner | Current model provides stronger accountability |
| Subscriber schema | Package/network fields largely on subscriber | Separate subscriber, service, credential, and assignment entities | Current model supports multiple services and cleaner history |
| Money/IDs/time | `DECIMAL(18,2)`, `BIGSERIAL`, mostly plain timestamps | Minor units, sortable UUID proposal, timezone-aware UTC | Current conventions are more robust for global SaaS |
| Network side effects | Direct calls in business/database flow | Outbox, workers, desired/observed reconciliation | Current model must prevail |
| RADIUS history | Some direct stale-session closure and fixed retention | Duplicate/out-of-order handling and policy-driven retention | Current model preserves observed history more safely |
| Audit | Generic activity table with old/new JSONB | Redacted, append-only, correlated, tamper-evident audit families | Current model is substantially stronger |
| Delivery | Component list and future features | Phases, gates, migration, restore, training, acceptance | Current plan is much more complete |

### 6.3 Valuable supplied-only or underrepresented workflows

These should receive requirement IDs and explicit accept/redesign/defer/reject decisions:

1. Exact Model A one-tier-down account provisioning and managed downline reassignment.
2. Parent-bounded staff permission delegation: effective staff permission is the intersection of staff and parent permissions, with dynamic parent revocation.
3. Package-assignment phase-out with existing-subscriber grandfathering.
4. Relocation across address, FAT/DP, NAS, static IP, and old-session Disconnect.
5. Authorized MAC reset and secure auto-learn on next authentication.
6. ONT ownership, recovery, return, and unrecovered-equipment lifecycle.
7. Legacy import that preserves paid expiry and does not charge wholesale again.
8. Specific upgrade/downgrade CoA/Disconnect fallback scenarios.
9. Zabbix webhook → affected branch/area → outage/ticket/notification automation.
10. MikroTik ping/traceroute and IP-pool synchronization.
11. WhatsApp Business messaging.
12. Full attendance, leave, and payroll—currently outside the initial scope.
13. Branch defaulter registry—requires privacy and legal review before consideration.
14. Pure rolling renewal and trust/arrears behavior if confirmed as the launch operating model.

### 6.4 Additional technical defects in the supplied plan

**Tenant/branch narrative does not match its DDL.** Core subscriber, package, invoice, wallet, and RADIUS tables frequently lack the branch keys that the narrative says exist on every operational table. Many relationships also lack composite same-tenant constraints.

**Parent lineage is called immutable while downline migration changes parents.** A controlled administrative hierarchy change or versioned hierarchy model is needed; the test expectations and migration tool cannot both treat current lineage as immutable.

**Package grandfathering is inconsistent.** Different sections promise continuation until migration versus continuation only until the next advance renewal. Boolean active/inactive uniqueness also cannot retain multiple historical assignment versions.

**Rolling-date behavior is inconsistent.** The billing anchor is called permanent but later changed by late payment, while migration derives activation using a universal 30-day subtraction that conflicts with calendar-month rules.

**Customer deletion semantics are unsafe.** “Permanent delete” versus soft delete conflicts; arrears write-off, customer-credit forfeiture, and ONT recovery can occur without sufficient accounting and segregation-of-duties controls.

**RADIUS accounting cleanup can falsify history.** Directly closing sessions on reauthentication/NAS reboot can fabricate end times and distort usage when late Stop/Interim packets arrive. Current observed-state and stale-session rules should replace it.

**OLT provisioning lacks failure compensation.** Wallet deduction followed by an OLT command needs timeout, retry, observed-state confirmation, and recovery. Unrestricted Telnet should not be a normal secure deployment option.

**Credential handling is under-specified.** Ordinary PPPoE password fields and password-bearing migration CSVs need explicit encryption/protection, transport, retention, access, and destruction controls.

**Performance guarantees are unjustified.** Fixed claims such as near-zero partition cleanup with zero locking/CPU impact and universal sub-10 ms usage queries require workload-specific benchmarks.

**Several SQL sketches contain integrity problems.** Examples include contradictory ticket creator nullability, allocation invariants written only as comments, destructive cascade choices, and username-reuse ambiguity in RADIUS history. They should inform requirements, not be used as production schema.

### 6.5 Capabilities the current plan adds beyond the supplied document

- Screenshot-driven feature traceability and controlled parity decisions.
- Original UI, accessibility, responsive design, and localization architecture.
- Multiple independently subscribed services per subscriber.
- Vendor-neutral policy compilation, IPv6/prefix delegation, and explicit multi-vendor support gates.
- Deep FTTH topology, diagnostics, outage correlation, and field work orders.
- Secure captive portal, vouchers, API clients, outgoing webhooks, and provider adapters.
- SaaS entitlements, subscriber measurement, self-hosted licensing, and vendor economics.
- Transactional, redacted, correlated, tamper-resistant audit logging.
- Threat modeling, privacy controls, secret management, and security-release validation.
- Capacity objectives, observability, DR exercises, CI/CD, backward-compatible migrations, and release governance.
- Team responsibilities, training, operational handover, risk register, and definition of done.

## 7. Recommended Merge Strategy

### Adopt after correcting semantics

- Configurable advance renewal notices.
- Trust activation and trust-funded arrears.
- Reseller-selected payment allocation.
- Negotiated wholesale spread cascade.
- Rolling month-end snap-back and explicit late-renewal policy.
- Partner credit ledger and aging.
- ONT ownership categories and return workflow.
- Expiry-based revenue forecasting.

### Preserve from the current plan

- Double-entry immutable accounting and wallet-liability treatment.
- Explicit wholesale/commission agreement selection.
- Independent account, service, connection, invoice, payment, and job states.
- Versioned financial/pricing/hierarchy snapshots.
- Outbox/inbox, idempotency, and asynchronous network provisioning.
- Comprehensive redacted and tamper-resistant audit trail.
- SaaS/self-hosted product model and TypeScript/Rust boundary.

### Reject rather than merge literally

- Infinite Admin wallets or unbacked wallet credit.
- “100% of arrears collection is profit.”
- Unconditional multiple-of-10 database constraints.
- Invoice-period rewriting after late payment.
- Hard-delete-style financial correction.
- Automatic forfeiture of customer credit.
- Automatic return of sold equipment without physical/financial confirmation.
- Synchronous RADIUS calls inside financial transactions.
- Cooldowns as a substitute for idempotency.

## 8. Final Conclusion

The supplied document is a valuable **operational requirements source**, particularly for the exact wholesale-reseller business the ISP may want to run. It is not a safe drop-in replacement for the current master plan's accounting, network transaction, security, and delivery architecture.

The next master-plan revision should add a dedicated **Prepaid Wholesale and Trust-Arrears Addendum** containing corrected requirement IDs, document/state models, journal mappings, hierarchy snapshots, idempotency constraints, and acceptance examples. It should not copy the supplied DDL or pseudocode unchanged.
