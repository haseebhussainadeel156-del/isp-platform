# ADR-004: Double-Entry Ledger & Immutable Financial Documents

- **Status:** Accepted (Phase 3)
- **Date:** 2026-12-29
- **Context:** Every monetary event (deposits, transfers, activations, invoices, payments, credit notes, write-offs, recoveries, reversals) must be auditable, reconcilable, and safe under retries and concurrency.

## Decision

1. **Single posting choke point:** All journals flow through `LedgerService.postJournalTx` inside one database transaction. Scattered inserts into `journal_entries` or `journal_lines` are prohibited.
2. **Database-enforced invariants:**
   - `journal_lines_one_sided_positive` CHECK constraint enforces strictly one positive side (debit OR credit) per line.
   - `journal_lines_balance_check` `DEFERRABLE INITIALLY DEFERRED` constraint trigger rejects any unbalanced journal (`SUM(debit) <> SUM(credit)` or `< 2` lines) at `COMMIT`.
   - `journal_lines_no_update` trigger blocks `UPDATE` and `DELETE`; `isp_app` has `SELECT, INSERT` grants only.
   - Unique `(tenant_id, posting_key)` prevents duplicate postings on retries or replays.
3. **Fiscal periods:** Backdated posting into `SOFT_CLOSE` or `HARD_CLOSE` periods is blocked. Reopening requires `finance.period.reopen` with mandatory audited reason.
4. **Immutable documents:** Pro-forma renewal notices (`renewal_notices`) produce zero ledger rows and zero tax. Issued invoices cannot be voided directly — corrections use credit notes (reversing exact original tax lines) or compensating journals.
5. **Reversals & C-17:** Full activation reversals are allowed within 24 h. Upstream margin credits inside the 2 h pending window cancel cleanly; released credits generate an IOU clawback auto-repaid from future deposits.
