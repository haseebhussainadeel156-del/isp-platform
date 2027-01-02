/**
 * Double-entry ledger definitions, invariants & golden vector builders (H1–H3 / K1 / Addendum A §4).
 */

export type GlAccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE' | 'CONTRA';

export interface DefaultGlAccountDef {
  readonly code: string;
  readonly name: string;
  readonly accountType: GlAccountType;
}

/** Master plan §14.2 + Addendum A §4 chart of accounts draft (F-001). */
export const DEFAULT_CHART_OF_ACCOUNTS: readonly DefaultGlAccountDef[] = [
  { code: '1000', name: 'Cash & Bank', accountType: 'ASSET' },
  { code: '1100', name: 'Accounts Receivable', accountType: 'ASSET' },
  { code: '1150', name: 'Partner Loan Receivable', accountType: 'ASSET' },
  { code: '1200', name: 'Reseller Collections Receivable', accountType: 'ASSET' },
  { code: '1300', name: 'Equipment & Inventory', accountType: 'ASSET' },
  { code: '2000', name: 'Partner Wallet Liability', accountType: 'LIABILITY' },
  { code: '2100', name: 'Customer Account Credit', accountType: 'LIABILITY' },
  { code: '2200', name: 'Tax Payable', accountType: 'LIABILITY' },
  { code: '2300', name: 'Supplier Payable', accountType: 'LIABILITY' },
  { code: '3000', name: 'Owner Equity', accountType: 'EQUITY' },
  { code: '4000', name: 'Wholesale Revenue', accountType: 'REVENUE' },
  { code: '4100', name: 'Retail Revenue', accountType: 'REVENUE' },
  { code: '4200', name: 'Bad-Debt Recovery Income', accountType: 'REVENUE' },
  { code: '4300', name: 'Equipment Sales Revenue', accountType: 'REVENUE' },
  { code: '4900', name: 'Trust Arrears Recovery (Contra)', accountType: 'CONTRA' },
  { code: '5000', name: 'Base Bandwidth Cost (COGS)', accountType: 'EXPENSE' },
  { code: '5100', name: 'Promotions Expense', accountType: 'EXPENSE' },
  { code: '5200', name: 'Bad-Debt Expense', accountType: 'EXPENSE' },
  { code: '5300', name: 'Equipment Cost (COGS)', accountType: 'EXPENSE' },
] as const;

export interface JournalLineInput {
  readonly accountCode: string;
  readonly debitMinor: bigint;
  readonly creditMinor: bigint;
  readonly partnerId?: string | null;
  readonly subscriberId?: string | null;
  readonly invoiceId?: string | null;
  readonly memo?: string | null;
}

export class UnbalancedJournalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnbalancedJournalError';
  }
}

/** Validates double-entry balance and one-sided non-negative line invariants. */
export function assertBalancedLines(lines: readonly JournalLineInput[]): { totalMinor: bigint } {
  if (lines.length < 2) {
    throw new UnbalancedJournalError('A journal entry must contain at least 2 lines.');
  }
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    if (line.debitMinor < 0n || line.creditMinor < 0n) {
      throw new UnbalancedJournalError(`Negative amount on account ${line.accountCode}.`);
    }
    const hasDebit = line.debitMinor > 0n;
    const hasCredit = line.creditMinor > 0n;
    if (hasDebit === hasCredit) {
      throw new UnbalancedJournalError(
        `Account ${line.accountCode}: exactly one of debitMinor or creditMinor must be positive.`,
      );
    }
    debit += line.debitMinor;
    credit += line.creditMinor;
  }
  if (debit !== credit) {
    throw new UnbalancedJournalError(`Unbalanced journal: debit=${debit} != credit=${credit}.`);
  }
  return { totalMinor: debit };
}

/** Builds exact opposite lines for controlled journal reversal (WS-REV-002). */
export function invertJournalLines(lines: readonly JournalLineInput[]): JournalLineInput[] {
  return lines.map((l) => ({
    accountCode: l.accountCode,
    debitMinor: l.creditMinor,
    creditMinor: l.debitMinor,
    partnerId: l.partnerId ?? null,
    subscriberId: l.subscriberId ?? null,
    invoiceId: l.invoiceId ?? null,
    memo: l.memo ? `Reversal: ${l.memo}` : 'Reversal',
  }));
}

export interface WholesaleActivationChainNode {
  readonly partnerId: string;
  readonly wholesaleMinor: bigint;
}

/**
 * Builds Addendum A §4 / WS-T1 wholesale activation lines:
 * - Activating reseller (last node) wallet debited its wholesaleMinor; Cr 4000 Wholesale Revenue.
 * - Each upstream partner credited `(child.wholesaleMinor - self.wholesaleMinor)` from 4000 Wholesale Revenue.
 * - Net Wholesale Revenue (credit - debit on 4000) ALWAYS equals root Franchise's rate (e.g. $18.00).
 */
export function buildWholesaleActivationLines(
  rootToActivatingChain: readonly WholesaleActivationChainNode[],
  subscriberId?: string | null,
  invoiceId?: string | null,
): { lines: JournalLineInput[]; netWholesaleRevenueMinor: bigint; activatingDebitMinor: bigint; margins: Array<{ partnerId: string; marginMinor: bigint }> } {
  if (rootToActivatingChain.length === 0) {
    throw new Error('Activation chain must include at least the activating reseller.');
  }
  const activating = rootToActivatingChain[rootToActivatingChain.length - 1];
  const lines: JournalLineInput[] = [
    {
      accountCode: '2000',
      debitMinor: activating.wholesaleMinor,
      creditMinor: 0n,
      partnerId: activating.partnerId,
      subscriberId: subscriberId ?? null,
      invoiceId: invoiceId ?? null,
      memo: 'Wholesale activation debit',
    },
    {
      accountCode: '4000',
      debitMinor: 0n,
      creditMinor: activating.wholesaleMinor,
      subscriberId: subscriberId ?? null,
      invoiceId: invoiceId ?? null,
      memo: 'Wholesale revenue gross',
    },
  ];

  const margins: Array<{ partnerId: string; marginMinor: bigint }> = [];
  let totalMargins = 0n;
  for (let i = rootToActivatingChain.length - 2; i >= 0; i--) {
    const upstream = rootToActivatingChain[i];
    const directChild = rootToActivatingChain[i + 1];
    const marginMinor = directChild.wholesaleMinor - upstream.wholesaleMinor;
    if (marginMinor > 0n) {
      lines.push(
        {
          accountCode: '4000',
          debitMinor: marginMinor,
          creditMinor: 0n,
          partnerId: upstream.partnerId,
          subscriberId: subscriberId ?? null,
          invoiceId: invoiceId ?? null,
          memo: 'Upstream margin share',
        },
        {
          accountCode: '2000',
          debitMinor: 0n,
          creditMinor: marginMinor,
          partnerId: upstream.partnerId,
          subscriberId: subscriberId ?? null,
          invoiceId: invoiceId ?? null,
          memo: 'Upstream margin credit (pending 2h)',
        },
      );
      totalMargins += marginMinor;
      margins.push({ partnerId: upstream.partnerId, marginMinor });
    }
  }

  assertBalancedLines(lines);
  return {
    lines,
    netWholesaleRevenueMinor: activating.wholesaleMinor - totalMargins,
    activatingDebitMinor: activating.wholesaleMinor,
    margins,
  };
}

export interface AgingBuckets {
  current: bigint;
  days0to30: bigint;
  days31to60: bigint;
  days61to90: bigint;
  days90plus: bigint;
  total: bigint;
}

export function computeAgingBuckets(
  items: ReadonlyArray<{ dueDate: Date; outstandingMinor: bigint }>,
  asOf: Date,
): AgingBuckets {
  const buckets: AgingBuckets = {
    current: 0n,
    days0to30: 0n,
    days31to60: 0n,
    days61to90: 0n,
    days90plus: 0n,
    total: 0n,
  };
  for (const item of items) {
    if (item.outstandingMinor <= 0n) continue;
    const overdueDays = Math.floor((asOf.getTime() - item.dueDate.getTime()) / 86_400_000);
    if (overdueDays <= 0) buckets.current += item.outstandingMinor;
    else if (overdueDays <= 30) buckets.days0to30 += item.outstandingMinor;
    else if (overdueDays <= 60) buckets.days31to60 += item.outstandingMinor;
    else if (overdueDays <= 90) buckets.days61to90 += item.outstandingMinor;
    else buckets.days90plus += item.outstandingMinor;
    buckets.total += item.outstandingMinor;
  }
  return buckets;
}
