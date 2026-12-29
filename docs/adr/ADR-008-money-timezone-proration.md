# ADR-008: Money Representation, Timezone Anchors, Numbering & Proration

- **Status:** Accepted (Phase 3)
- **Date:** 2026-12-29
- **Context:** Floating-point arithmetic, implicit timezone handling, and inconsistent rounding cause irreconcilable invoices and ledger drift.

## Decision

1. **Integer minor units only:** All monetary columns use PostgreSQL `BIGINT` minor units and TypeScript `bigint`. Floating-point arithmetic is banned from money and tax paths.
2. **Fixed-30 proration (C-18 / WS-CAL-006):** Custom activations (1–365 days) use `monthly × days ÷ 30` rounded `HALF_UP` once per line. Wallet deductions are always exact to the smallest minor unit; customer suggestions may round to tenant price step (`billing.price_step`) without dropping below the seller's prorated wholesale cost.
3. **Rolling billing anchors (WS-CAL-001/002):** Monthly subscriptions anchor to `anchor_day` and snap back after shorter months (`Jan 31 → Feb 28 → Mar 31`). Late payments re-anchor from the payment date.
4. **Document numbering:** Tenant-scoped atomic sequences (`invoice_sequences`) issue gap-free fiscal prefixes (`INV-YYYY-NNNNNN`, `CN-YYYY-NNNNNN`, `RCP-YYYY-NNNNNN`, `JRN-YYYY-NNNNNN`).
5. **Tax snapshot immutability (C-20):** Tax is calculated once at invoice creation using tenant config (`compound` flag, priority order, `EXCLUSIVE`/`INCLUSIVE`, `HALF_UP`/`HALF_EVEN`/`TRUNCATE`) and stored as a frozen JSON snapshot. Future config edits never alter historical invoices.
6. **Cash-basis dashboard trio (C-15):** Primary dashboard surfaces **Collected**, **Awaiting Collection**, and **Profit** derived strictly from immutable journals and payment allocations.
