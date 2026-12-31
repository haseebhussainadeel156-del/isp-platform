-- Wallet overhaul: track loan_balance_minor on partner_wallets and add explicit WalletJournalLineType values.
ALTER TABLE "partner_wallets"
  ADD COLUMN IF NOT EXISTS "loan_balance_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TYPE "WalletJournalLineType" ADD VALUE IF NOT EXISTS 'WITHDRAWAL';
ALTER TYPE "WalletJournalLineType" ADD VALUE IF NOT EXISTS 'RETURN_TO_PARENT';
ALTER TYPE "WalletJournalLineType" ADD VALUE IF NOT EXISTS 'LOAN';
ALTER TYPE "WalletJournalLineType" ADD VALUE IF NOT EXISTS 'PROMO';
ALTER TYPE "WalletJournalLineType" ADD VALUE IF NOT EXISTS 'LOAN_REPAYMENT';
