import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import type { Prisma } from '@isp/database';
import {
  DEFAULT_CHART_OF_ACCOUNTS,
  UnbalancedJournalError,
  assertBalancedLines,
  computeAgingBuckets,
  invertJournalLines,
  type JournalLineInput,
} from '@isp/domain';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';

export const createPeriodSchema = z.object({
  code: z.string().trim().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM format, e.g. 2026-12.'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const closePeriodSchema = z.object({
  mode: z.enum(['SOFT_CLOSE', 'HARD_CLOSE']).default('HARD_CLOSE'),
});

export const reopenPeriodSchema = z.object({
  reason: z.string().trim().min(5).max(400),
});

export const postJournalSchema = z.object({
  postingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceType: z.string().trim().min(2).max(60),
  sourceId: z.string().trim().max(120).nullable().optional(),
  postingKey: z.string().trim().min(3).max(160),
  legalEntityCode: z.string().trim().min(2).max(40).default('ISP'),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  description: z.string().trim().min(2).max(400),
  lines: z
    .array(
      z.object({
        accountCode: z.string().trim().min(2).max(20),
        debitMinor: z.coerce.bigint().min(0n),
        creditMinor: z.coerce.bigint().min(0n),
        partnerId: z.string().uuid().nullable().optional(),
        subscriberId: z.string().uuid().nullable().optional(),
        invoiceId: z.string().uuid().nullable().optional(),
        memo: z.string().trim().max(240).nullable().optional(),
      }),
    )
    .min(2),
});

export const resolveExceptionSchema = z.object({
  resolutionNote: z.string().trim().min(5).max(500),
});

export interface PostJournalTxInput {
  tenantId: string;
  branchId?: string | null;
  postingDate: Date;
  sourceType: string;
  sourceId?: string | null;
  postingKey: string;
  legalEntityCode?: string;
  currency?: string;
  description: string;
  lines: JournalLineInput[];
  reversalOfId?: string | null;
  actorUserId?: string | null;
}

@Injectable()
export class LedgerService {
  constructor(private readonly db: DatabaseService) {}

  async nextSequenceTx(tx: Prisma.TransactionClient, tenantId: string, docPrefix: string, fiscalYear: number): Promise<string> {
    const seq = await tx.invoiceSequence.upsert({
      where: { tenantId_docPrefix_fiscalYear: { tenantId, docPrefix, fiscalYear } },
      create: { tenantId, docPrefix, fiscalYear, nextValue: 2 },
      update: { nextValue: { increment: 1 } },
    });
    const num = seq.nextValue - 1;
    return `${docPrefix}-${fiscalYear}-${String(num).padStart(6, '0')}`;
  }

  async ensureChartOfAccountsTx(tx: Prisma.TransactionClient, tenantId: string, currency = 'USD') {
    const existing = await tx.glAccount.findMany({ where: { tenantId } });
    const byCode = new Map(existing.map((a) => [a.code, a]));
    for (const def of DEFAULT_CHART_OF_ACCOUNTS) {
      if (!byCode.has(def.code)) {
        const created = await tx.glAccount.create({
          data: { tenantId, code: def.code, name: def.name, accountType: def.accountType, currency, isSystem: true },
        });
        byCode.set(def.code, created);
      }
    }
    return byCode;
  }

  async resolveOpenPeriodTx(tx: Prisma.TransactionClient, tenantId: string, postingDate: Date) {
    const existing = await tx.fiscalPeriod.findFirst({
      where: { tenantId, startDate: { lte: postingDate }, endDate: { gte: postingDate } },
    });
    if (existing) {
      if (existing.status !== 'OPEN') {
        throw Errors.conflict(
          'FISCAL_PERIOD_CLOSED',
          `Fiscal period ${existing.code} is ${existing.status}. Backdated posting is blocked.`,
        );
      }
      return existing;
    }
    // Auto-create current month OPEN period if none defined yet
    const y = postingDate.getUTCFullYear();
    const m = postingDate.getUTCMonth();
    const code = `${y}-${String(m + 1).padStart(2, '0')}`;
    const startDate = new Date(Date.UTC(y, m, 1));
    const endDate = new Date(Date.UTC(y, m + 1, 0));
    return tx.fiscalPeriod.upsert({
      where: { tenantId_code: { tenantId, code } },
      create: { tenantId, code, startDate, endDate, status: 'OPEN' },
      update: {},
    });
  }

  /**
   * SINGLE CHOKE POINT for every journal posting in the platform (H2).
   * Enforces balanced lines, open fiscal period, idempotent postingKey,
   * and writes DB-trigger-verified immutable journal_lines.
   */
  async postJournalTx(tx: Prisma.TransactionClient, input: PostJournalTxInput) {
    // Idempotency check
    const existing = await tx.journalEntry.findFirst({
      where: { tenantId: input.tenantId, postingKey: input.postingKey },
      include: { lines: { include: { account: { select: { code: true, name: true, accountType: true } } } } },
    });
    if (existing) return { entry: existing, idempotentReplay: true };

    try {
      assertBalancedLines(input.lines);
    } catch (err) {
      if (err instanceof UnbalancedJournalError) {
        throw Errors.badRequest('UNBALANCED_JOURNAL', err.message);
      }
      throw err;
    }

    const period = await this.resolveOpenPeriodTx(tx, input.tenantId, input.postingDate);
    const currency = input.currency ?? 'USD';
    const accountMap = await this.ensureChartOfAccountsTx(tx, input.tenantId, currency);

    for (const line of input.lines) {
      if (!accountMap.has(line.accountCode)) {
        throw Errors.badRequest('UNKNOWN_GL_ACCOUNT', `Unknown GL account code "${line.accountCode}".`);
      }
    }

    const entryNumber = await this.nextSequenceTx(
      tx,
      input.tenantId,
      'JRN',
      input.postingDate.getUTCFullYear(),
    );

    const entry = await tx.journalEntry.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        entryNumber,
        postingDate: input.postingDate,
        fiscalPeriodId: period.id,
        sourceType: input.sourceType,
        sourceId: input.sourceId ?? null,
        postingKey: input.postingKey,
        legalEntityCode: input.legalEntityCode ?? 'ISP',
        currency,
        description: input.description,
        reversalOfId: input.reversalOfId ?? null,
        createdByUserId: input.actorUserId ?? null,
        lines: {
          create: input.lines.map((l) => ({
            tenantId: input.tenantId,
            accountId: accountMap.get(l.accountCode)!.id,
            debitMinor: l.debitMinor,
            creditMinor: l.creditMinor,
            currency,
            partnerId: l.partnerId ?? null,
            subscriberId: l.subscriberId ?? null,
            invoiceId: l.invoiceId ?? null,
            memo: l.memo ?? null,
          })),
        },
      },
      include: { lines: { include: { account: { select: { code: true, name: true, accountType: true } } } } },
    });

    return { entry, idempotentReplay: false };
  }

  // --- Accounts & Periods API ---

  async seedAccounts(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const map = await this.ensureChartOfAccountsTx(tx, auth.tenantId!, 'USD');
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'accounts.seeded',
        resourceType: 'ledger_account',
        resourceId: auth.tenantId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { count: map.size },
      });
      return { data: Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code)) };
    });
  }

  async listAccounts(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const map = await this.ensureChartOfAccountsTx(tx, auth.tenantId!, 'USD');
      return { data: Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code)) };
    });
  }

  async listPeriods(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.fiscalPeriod.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: { startDate: 'desc' },
      });
      return { data: rows };
    });
  }

  async createPeriod(auth: AuthContext, input: z.infer<typeof createPeriodSchema>) {
    const startDate = new Date(`${input.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${input.endDate}T00:00:00.000Z`);
    if (startDate > endDate) {
      throw Errors.validation('Fiscal period startDate must be on or before endDate.');
    }
    try {
      const period = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const overlapping = await tx.fiscalPeriod.findFirst({
          where: {
            tenantId: auth.tenantId!,
            startDate: { lte: endDate },
            endDate: { gte: startDate },
          },
          select: { code: true },
        });
        if (overlapping) {
          throw Errors.conflict(
            'PERIOD_OVERLAP',
            `Period dates overlap existing fiscal period "${overlapping.code}".`,
          );
        }
        const created = await tx.fiscalPeriod.create({
          data: {
            tenantId: auth.tenantId!,
            code: input.code,
            startDate,
            endDate,
            status: 'OPEN',
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'fiscal_period.created',
          resourceType: 'fiscal_period',
          resourceId: created.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { code: created.code },
        });
        return created;
      });
      return { data: period };
    } catch (err) {
      if (isUniqueViolation(err)) throw Errors.conflict('PERIOD_EXISTS', 'Fiscal period already exists.');
      throw err;
    }
  }

  async closePeriod(auth: AuthContext, id: string, mode: 'SOFT_CLOSE' | 'HARD_CLOSE') {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const period = await tx.fiscalPeriod.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!period) throw Errors.notFound('PERIOD_NOT_FOUND', 'Fiscal period not found.');
      if (period.status === 'HARD_CLOSE' && mode === 'SOFT_CLOSE') {
        throw Errors.conflict(
          'INVALID_PERIOD_TRANSITION',
          'Cannot downgrade a HARD_CLOSE fiscal period to SOFT_CLOSE. Use the reopen endpoint with a reason.',
        );
      }
      const updated = await tx.fiscalPeriod.update({
        where: { id: period.id },
        data: { status: mode, closedAt: new Date(), closedByUserId: auth.userId },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'fiscal_period.closed',
        resourceType: 'fiscal_period',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { code: updated.code, mode },
      });
      return { data: updated };
    });
  }

  async reopenPeriod(auth: AuthContext, id: string, reason: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const period = await tx.fiscalPeriod.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!period) throw Errors.notFound('PERIOD_NOT_FOUND', 'Fiscal period not found.');
      if (period.status === 'OPEN') {
        throw Errors.conflict('PERIOD_ALREADY_OPEN', 'This fiscal period is already OPEN.');
      }
      const updated = await tx.fiscalPeriod.update({
        where: { id: period.id },
        data: { status: 'OPEN', reopenedReason: reason },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'fiscal_period.reopened',
        resourceType: 'fiscal_period',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { code: updated.code, reason },
      });
      return { data: updated };
    });
  }

  // --- Journals API ---

  private resolveBranchScope(auth: AuthContext, requestedBranchId?: string): string | undefined {
    if (auth.branchId) {
      if (requestedBranchId && requestedBranchId !== auth.branchId) {
        throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view ledger records for your own branch.');
      }
      return auth.branchId;
    }
    return requestedBranchId;
  }

  async listJournals(auth: AuthContext, limit = 50, branchId?: string) {
    const scopeBranchId = this.resolveBranchScope(auth, branchId);
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const entries = await tx.journalEntry.findMany({
        where: { tenantId: auth.tenantId!, ...(scopeBranchId ? { branchId: scopeBranchId } : {}) },
        include: { lines: { include: { account: { select: { code: true, name: true, accountType: true } } } } },
        orderBy: [{ createdAt: 'desc' }],
        take: Math.min(Math.max(1, limit), 200),
      });
      return { data: entries.map((e) => this.serializeEntry(e)) };
    });
  }

  async getJournal(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const entry = await tx.journalEntry.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        include: { lines: { include: { account: { select: { code: true, name: true, accountType: true } } } } },
      });
      if (!entry) throw Errors.notFound('JOURNAL_NOT_FOUND', 'Journal entry not found.');
      return { data: this.serializeEntry(entry) };
    });
  }

  async postManualJournal(auth: AuthContext, input: z.infer<typeof postJournalSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const result = await this.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(`${input.postingDate}T00:00:00.000Z`),
        sourceType: input.sourceType,
        sourceId: input.sourceId ?? null,
        postingKey: input.postingKey,
        legalEntityCode: input.legalEntityCode,
        currency: input.currency,
        description: input.description,
        lines: input.lines,
        actorUserId: auth.userId,
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: result.entry.branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'journal.posted',
        resourceType: 'journal_entry',
        resourceId: result.entry.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { entryNumber: result.entry.entryNumber, postingKey: input.postingKey, idempotentReplay: result.idempotentReplay },
      });
      return { data: { ...this.serializeEntry(result.entry), idempotentReplay: result.idempotentReplay } };
    });
  }

  async reverseJournalTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    journalId: string,
    reason: string,
    actorUserId: string,
  ) {
    const original = await tx.journalEntry.findFirst({
      where: { id: journalId, tenantId },
      include: { lines: { include: { account: true } } },
    });
    if (!original) throw Errors.notFound('JOURNAL_NOT_FOUND', 'Journal entry not found.');
    if (original.reversalOfId) {
      throw Errors.conflict('CANNOT_REVERSE_REVERSAL', 'A reversal journal entry cannot itself be reversed.');
    }
    if (original.reversedById) {
      throw Errors.conflict('ALREADY_REVERSED', 'This journal entry has already been reversed.');
    }

    const oppLines = invertJournalLines(
      original.lines.map((l) => ({
        accountCode: l.account.code,
        debitMinor: l.debitMinor,
        creditMinor: l.creditMinor,
        partnerId: l.partnerId,
        subscriberId: l.subscriberId,
        invoiceId: l.invoiceId,
        memo: l.memo,
      })),
    );
    const { entry: reversal } = await this.postJournalTx(tx, {
      tenantId,
      branchId: original.branchId,
      postingDate: new Date(),
      sourceType: 'REVERSAL',
      sourceId: original.id,
      postingKey: `rev:${original.id}`,
      legalEntityCode: original.legalEntityCode,
      currency: original.currency,
      description: `Reversal of ${original.entryNumber}: ${reason}`,
      lines: oppLines,
      reversalOfId: original.id,
      actorUserId,
    });
    await tx.journalEntry.update({ where: { id: original.id }, data: { reversedById: reversal.id } });
    return reversal;
  }

  async reverseJournal(auth: AuthContext, id: string, reason: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      if (auth.branchId) {
        const target = await tx.journalEntry.findFirst({
          where: { id, tenantId: auth.tenantId!, branchId: auth.branchId },
          select: { id: true },
        });
        if (!target) throw Errors.notFound('JOURNAL_NOT_FOUND', 'Journal entry not found.');
      }
      const rev = await this.reverseJournalTx(tx, auth.tenantId!, id, reason, auth.userId);
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: rev.branchId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'journal.reversed',
        resourceType: 'journal_entry',
        resourceId: id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { reversalJournalId: rev.id, reason },
      });
      return { data: this.serializeEntry(rev) };
    });
  }

  // --- Stage K: Financial Reports & Reconciliation ---

  async trialBalance(auth: AuthContext, branchId?: string) {
    const scopeBranchId = this.resolveBranchScope(auth, branchId);
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const lines = await tx.journalLine.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(scopeBranchId ? { journalEntry: { branchId: scopeBranchId } } : {}),
        },
        include: { account: true },
      });
      const map = new Map<string, { code: string; name: string; accountType: string; debit: bigint; credit: bigint }>();
      let totalDebit = 0n;
      let totalCredit = 0n;
      for (const l of lines) {
        const cur = map.get(l.account.code) ?? {
          code: l.account.code,
          name: l.account.name,
          accountType: l.account.accountType,
          debit: 0n,
          credit: 0n,
        };
        cur.debit += l.debitMinor;
        cur.credit += l.creditMinor;
        totalDebit += l.debitMinor;
        totalCredit += l.creditMinor;
        map.set(l.account.code, cur);
      }
      const rows = Array.from(map.values())
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((r) => ({
          code: r.code,
          name: r.name,
          accountType: r.accountType,
          debitMinor: r.debit.toString(),
          creditMinor: r.credit.toString(),
          netDebitMinusCreditMinor: (r.debit - r.credit).toString(),
        }));
      return {
        data: {
          asOf: new Date().toISOString(),
          balanced: totalDebit === totalCredit,
          totalDebitMinor: totalDebit.toString(),
          totalCreditMinor: totalCredit.toString(),
          rows,
        },
      };
    });
  }

  async profitAndLoss(auth: AuthContext, branchId?: string) {
    const scopeBranchId = this.resolveBranchScope(auth, branchId);
    const tb = (await this.trialBalance(auth, scopeBranchId)).data;
    let revenue = 0n;
    let expenses = 0n;
    let contra = 0n;
    for (const r of tb.rows) {
      const d = BigInt(r.debitMinor);
      const c = BigInt(r.creditMinor);
      if (r.accountType === 'REVENUE') revenue += c - d;
      if (r.accountType === 'CONTRA') contra += c - d;
      if (r.accountType === 'EXPENSE') expenses += d - c;
    }
    // Report cash-collected basis alongside GL accrual figures until full cash-basis subledger recognition lands.
    const cashPayments = await this.db.withTenant(auth.tenantId!, async (tx) => {
      let branchJournalIds: string[] | undefined;
      if (scopeBranchId) {
        const branchEntries = await tx.journalEntry.findMany({
          where: { tenantId: auth.tenantId!, branchId: scopeBranchId },
          select: { id: true },
        });
        branchJournalIds = branchEntries.map((e) => e.id);
        if (branchJournalIds.length === 0) return 0n;
      }
      const agg = await tx.payment.aggregate({
        where: {
          tenantId: auth.tenantId!,
          status: 'SUCCEEDED',
          ...(branchJournalIds ? { postedJournalId: { in: branchJournalIds } } : {}),
        },
        _sum: { amountMinor: true },
      });
      return agg._sum.amountMinor ?? 0n;
    });
    const netRevenue = revenue + contra;
    return {
      data: {
        asOf: tb.asOf,
        basis: 'CASH_BASIS_C15',
        cashCollectedMinor: cashPayments.toString(),
        revenueMinor: netRevenue.toString(),
        contraMinor: contra.toString(),
        expensesMinor: expenses.toString(),
        profitMinor: (cashPayments - expenses).toString(),
        accrualProfitMinor: (netRevenue - expenses).toString(),
      },
    };
  }

  async balanceSheet(auth: AuthContext, branchId?: string) {
    const scopeBranchId = this.resolveBranchScope(auth, branchId);
    const tb = (await this.trialBalance(auth, scopeBranchId)).data;
    let assets = 0n;
    let liabilities = 0n;
    let equity = 0n;
    let revenue = 0n;
    let contra = 0n;
    let expenses = 0n;
    for (const r of tb.rows) {
      const d = BigInt(r.debitMinor);
      const c = BigInt(r.creditMinor);
      if (r.accountType === 'ASSET') assets += d - c;
      if (r.accountType === 'LIABILITY') liabilities += c - d;
      if (r.accountType === 'EQUITY') equity += c - d;
      if (r.accountType === 'REVENUE') revenue += c - d;
      if (r.accountType === 'CONTRA') contra += c - d;
      if (r.accountType === 'EXPENSE') expenses += d - c;
    }
    const retainedEarnings = revenue + contra - expenses;
    const totalEquity = equity + retainedEarnings;
    return {
      data: {
        asOf: tb.asOf,
        assetsMinor: assets.toString(),
        liabilitiesMinor: liabilities.toString(),
        equityMinor: totalEquity.toString(),
        retainedEarningsMinor: retainedEarnings.toString(),
        balanced: assets === liabilities + totalEquity,
      },
    };
  }

  async arAging(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const invoices = await tx.invoice.findMany({
        where: {
          tenantId: auth.tenantId!,
          docType: 'INVOICE',
          status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        },
        include: { allocations: { select: { amountMinor: true } } },
      });
      const items = invoices.map((inv) => {
        const paid = inv.allocations.reduce((sum, a) => sum + a.amountMinor, 0n);
        return { dueDate: inv.dueDate, outstandingMinor: inv.totalAmountMinor - paid };
      });
      const buckets = computeAgingBuckets(items, new Date());
      return {
        data: {
          asOf: new Date().toISOString(),
          currentMinor: buckets.current.toString(),
          days0to30Minor: buckets.days0to30.toString(),
          days31to60Minor: buckets.days31to60.toString(),
          days61to90Minor: buckets.days61to90.toString(),
          days90plusMinor: buckets.days90plus.toString(),
          totalMinor: buckets.total.toString(),
        },
      };
    });
  }

  async dashboardTrio(auth: AuthContext) {
    const [pnl, aging, collectedSum] = await Promise.all([
      this.profitAndLoss(auth),
      this.arAging(auth),
      this.db.withTenant(auth.tenantId!, (tx) =>
        tx.payment.aggregate({
          where: { tenantId: auth.tenantId!, status: 'SUCCEEDED' },
          _sum: { amountMinor: true },
        }),
      ),
    ]);
    return {
      data: {
        asOf: new Date().toISOString(),
        collectedMinor: (collectedSum._sum.amountMinor ?? 0n).toString(),
        awaitingCollectionMinor: aging.data.totalMinor,
        profitMinor: pnl.data.profitMinor,
      },
    };
  }

  /** K3 — Reconciliation job comparing wallet balances vs liability journal sums. */
  async runReconciliation(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const wallets = await tx.partnerWallet.findMany({ where: { tenantId: auth.tenantId! } });
      const createdExceptions = [];

      for (const w of wallets) {
        const journalAgg = await tx.journalLine.aggregate({
          where: {
            tenantId: auth.tenantId!,
            partnerId: w.partnerId,
            account: { code: '2000' },
          },
          _sum: { creditMinor: true, debitMinor: true },
        });
        const expected = (journalAgg._sum.creditMinor ?? 0n) - (journalAgg._sum.debitMinor ?? 0n);
        const actual = w.availableBalanceMinor + w.pendingBalanceMinor + w.heldBalanceMinor - w.iouBalanceMinor;
        const diff = actual - expected;

        if (diff !== 0n) {
          const existingOpen = await tx.reconciliationException.findFirst({
            where: {
              tenantId: auth.tenantId!,
              checkType: 'WALLET_VS_JOURNAL',
              resourceType: 'partner_wallet',
              resourceId: w.id,
              status: 'OPEN',
            },
          });
          if (existingOpen) continue;
          const ex = await tx.reconciliationException.create({
            data: {
              tenantId: auth.tenantId!,
              checkType: 'WALLET_VS_JOURNAL',
              severity: 'HIGH',
              resourceType: 'partner_wallet',
              resourceId: w.id,
              expectedMinor: expected,
              actualMinor: actual,
              differenceMinor: diff,
              status: 'OPEN',
            },
          });
          createdExceptions.push(ex);
        }
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'reconciliation.run',
        resourceType: 'reconciliation',
        resourceId: auth.tenantId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { checkedWallets: wallets.length, exceptionsCreated: createdExceptions.length },
      });

      return {
        data: {
          checkedWallets: wallets.length,
          exceptionsCreated: createdExceptions.length,
          exceptions: createdExceptions.map((e) => ({
            ...e,
            expectedMinor: e.expectedMinor.toString(),
            actualMinor: e.actualMinor.toString(),
            differenceMinor: e.differenceMinor.toString(),
          })),
        },
      };
    });
  }

  async listExceptions(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.reconciliationException.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 100,
      });
      return {
        data: rows.map((e) => ({
          ...e,
          expectedMinor: e.expectedMinor.toString(),
          actualMinor: e.actualMinor.toString(),
          differenceMinor: e.differenceMinor.toString(),
        })),
      };
    });
  }

  async resolveException(auth: AuthContext, id: string, resolutionNote: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const ex = await tx.reconciliationException.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!ex) throw Errors.notFound('EXCEPTION_NOT_FOUND', 'Reconciliation exception not found.');
      const updated = await tx.reconciliationException.update({
        where: { id: ex.id },
        data: { status: 'RESOLVED', resolutionNote, resolvedByUserId: auth.userId, resolvedAt: new Date() },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'reconciliation.exception_resolved',
        resourceType: 'reconciliation_exception',
        resourceId: ex.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { resolutionNote, differenceMinor: ex.differenceMinor.toString() },
      });
      return {
        data: {
          ...updated,
          expectedMinor: updated.expectedMinor.toString(),
          actualMinor: updated.actualMinor.toString(),
          differenceMinor: updated.differenceMinor.toString(),
        },
      };
    });
  }

  private serializeEntry(e: {
    id: string;
    branchId: string | null;
    entryNumber: string;
    postingDate: Date;
    sourceType: string;
    sourceId: string | null;
    postingKey: string;
    legalEntityCode: string;
    currency: string;
    description: string;
    reversalOfId: string | null;
    reversedById: string | null;
    createdAt: Date;
    lines: Array<{
      id: string;
      debitMinor: bigint;
      creditMinor: bigint;
      partnerId: string | null;
      subscriberId: string | null;
      invoiceId: string | null;
      memo: string | null;
      account: { code: string; name: string; accountType: string };
    }>;
  }) {
    return {
      id: e.id,
      branchId: e.branchId,
      entryNumber: e.entryNumber,
      postingDate: e.postingDate.toISOString().slice(0, 10),
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      postingKey: e.postingKey,
      legalEntityCode: e.legalEntityCode,
      currency: e.currency,
      description: e.description,
      reversalOfId: e.reversalOfId,
      reversedById: e.reversedById,
      createdAt: e.createdAt.toISOString(),
      lines: e.lines.map((l) => ({
        id: l.id,
        accountCode: l.account.code,
        accountName: l.account.name,
        accountType: l.account.accountType,
        debitMinor: l.debitMinor.toString(),
        creditMinor: l.creditMinor.toString(),
        partnerId: l.partnerId,
        subscriberId: l.subscriberId,
        invoiceId: l.invoiceId,
        memo: l.memo,
      })),
    };
  }
}
