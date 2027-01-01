import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { Prisma } from '@isp/database';
import { buildWholesaleActivationLines, type WholesaleActivationChainNode } from '@isp/domain';
import { enqueueEvent } from '@isp/queue';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { DatabaseService } from '../database/database.module';
import { LedgerService } from '../ledger/ledger.service';
import { BillingService } from '../billing/billing.service';

export const recordPaymentSchema = z.object({
  subscriberId: z.string().uuid(),
  partnerId: z.string().uuid().nullable().optional(),
  method: z.enum(['CASH', 'BANK_MANUAL']).default('CASH'),
  amountMinor: z.coerce.bigint().min(1n),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  idempotencyKey: z.string().trim().min(4).max(160),
  payerName: z.string().trim().max(120).nullable().optional(),
  collectorUserId: z.string().uuid().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  evidenceFileId: z.string().uuid().nullable().optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  allocationStrategy: z.enum(['OLDEST_FIRST', 'SPECIFIC', 'SPREAD', 'FUND_NEW_ACTIVATION']).default('SPECIFIC'),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().uuid(),
        amountMinor: z.coerce.bigint().min(1n),
      }),
    )
    .default([]),
});

export const confirmHandoverSchema = z.object({
  handedOverMinor: z.coerce.bigint().min(0n),
  discrepancyReason: z.string().trim().max(400).nullable().optional(),
});

export const walletAmountSchema = z.object({
  amountMinor: z.coerce.bigint().min(1n),
  idempotencyKey: z.string().trim().min(4).max(160),
  description: z.string().trim().max(300).optional(),
  creditKind: z.enum(['LOAN', 'PROMO']).optional(),
});

export const walletTransferSchema = z.object({
  toPartnerId: z.string().uuid(),
  amountMinor: z.coerce.bigint().min(1n),
  idempotencyKey: z.string().trim().min(4).max(160),
  description: z.string().trim().max(300).optional(),
});

export const trustActivateSchema = z.object({
  partnerId: z.string().uuid(),
  subscriberId: z.string().uuid(),
  packageId: z.string().uuid(),
  noticeId: z.string().uuid().nullable().optional(),
  retailPriceMinor: z.coerce.bigint().min(1n).optional(),
  idempotencyKey: z.string().trim().min(4).max(160),
});

const TWO_HOURS_MS = 2 * 3_600_000;
const TWENTY_FOUR_HOURS_MS = 24 * 3_600_000;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly billing: BillingService,
  ) {}

  // --- J1, J2, J7: Manual Payments, Reseller-Selected Allocation, Customer Credit, Staff Cash Handover ---

  async recordPayment(auth: AuthContext, input: z.infer<typeof recordPaymentSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      // Idempotency check
      const existing = await tx.payment.findUnique({
        where: { tenantId_idempotencyKey: { tenantId: auth.tenantId!, idempotencyKey: input.idempotencyKey } },
        include: { allocations: true, custody: true },
      });
      if (existing) {
        return { data: { ...this.serializePayment(existing), idempotentReplay: true } };
      }

      const sub = await tx.subscriber.findFirst({ where: { id: input.subscriberId, tenantId: auth.tenantId! } });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');

      const paymentDate = input.paymentDate ? new Date(`${input.paymentDate}T00:00:00.000Z`) : new Date();
      // Validate allocations cap: Σ allocations <= payment AND <= each invoice outstanding
      const resolvedAllocations: Array<{ invoiceId: string; amountMinor: bigint }> = [];
      let totalAllocated = 0n;

      if (input.allocationStrategy === 'FUND_NEW_ACTIVATION') {
        // Deliberately leave old arrears untouched; full amount routes to customer credit
      } else if (input.allocationStrategy === 'OLDEST_FIRST') {
        const openInvoices = await tx.invoice.findMany({
          where: {
            tenantId: auth.tenantId!,
            subscriberId: sub.id,
            docType: 'INVOICE',
            status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          },
          include: { allocations: { select: { amountMinor: true } } },
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        });
        let remaining = input.amountMinor;
        for (const inv of openInvoices) {
          if (remaining <= 0n) break;
          const paid = inv.allocations.reduce((s, a) => s + a.amountMinor, 0n);
          const outstanding = inv.totalAmountMinor - paid;
          if (outstanding <= 0n) continue;
          const take = remaining < outstanding ? remaining : outstanding;
          resolvedAllocations.push({ invoiceId: inv.id, amountMinor: take });
          totalAllocated += take;
          remaining -= take;
        }
      } else if (input.allocationStrategy === 'SPREAD') {
        const openInvoices = await tx.invoice.findMany({
          where: {
            tenantId: auth.tenantId!,
            subscriberId: sub.id,
            docType: 'INVOICE',
            status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          },
          include: { allocations: { select: { amountMinor: true } } },
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        });
        const candidates = openInvoices
          .map((inv) => ({
            invoiceId: inv.id,
            outstanding: inv.totalAmountMinor - inv.allocations.reduce((s, a) => s + a.amountMinor, 0n),
          }))
          .filter((c) => c.outstanding > 0n);
        if (candidates.length > 0) {
          let remaining = input.amountMinor;
          const active = new Map(candidates.map((c) => [c.invoiceId, c.outstanding]));
          const allocated = new Map<string, bigint>();
          while (remaining > 0n && active.size > 0) {
            const share = remaining / BigInt(active.size);
            if (share === 0n) {
              for (const [invId, out] of Array.from(active.entries())) {
                if (remaining <= 0n) break;
                const add = out < remaining ? out : remaining;
                allocated.set(invId, (allocated.get(invId) ?? 0n) + add);
                remaining -= add;
                if (add >= out) active.delete(invId);
                else active.set(invId, out - add);
              }
              break;
            }
            for (const [invId, out] of Array.from(active.entries())) {
              const add = out < share ? out : share;
              allocated.set(invId, (allocated.get(invId) ?? 0n) + add);
              remaining -= add;
              if (add >= out) active.delete(invId);
              else active.set(invId, out - add);
            }
          }
          for (const [invoiceId, amountMinor] of allocated.entries()) {
            if (amountMinor > 0n) {
              resolvedAllocations.push({ invoiceId, amountMinor });
              totalAllocated += amountMinor;
            }
          }
        }
      } else {
        for (const alloc of input.allocations) {
          const inv = await tx.invoice.findFirst({
            where: { id: alloc.invoiceId, subscriberId: sub.id, tenantId: auth.tenantId! },
            include: { allocations: { select: { amountMinor: true } } },
          });
          if (!inv) throw Errors.notFound('INVOICE_NOT_FOUND', `Invoice ${alloc.invoiceId} not found.`);
          if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) {
            throw Errors.conflict('INVOICE_NOT_OPEN', `Invoice ${inv.invoiceNumber} is ${inv.status}.`);
          }
          const alreadyPaid = inv.allocations.reduce((s, a) => s + a.amountMinor, 0n);
          const outstanding = inv.totalAmountMinor - alreadyPaid;
          if (alloc.amountMinor > outstanding) {
            throw Errors.conflict(
              'ALLOCATION_EXCEEDS_OUTSTANDING',
              `Allocation (${alloc.amountMinor}) exceeds invoice ${inv.invoiceNumber} outstanding (${outstanding}).`,
            );
          }
          resolvedAllocations.push(alloc);
          totalAllocated += alloc.amountMinor;
        }
      }

      if (totalAllocated > input.amountMinor) {
        throw Errors.conflict(
          'ALLOCATION_EXCEEDS_PAYMENT',
          `Total allocations (${totalAllocated}) exceed payment amount (${input.amountMinor}).`,
        );
      }
      const surplus = input.amountMinor - totalAllocated;
      const receiptNumber = await this.ledger.nextSequenceTx(tx, auth.tenantId!, 'RCP', paymentDate.getUTCFullYear());

      // Split trust vs regular invoice allocations so AR (1100) always clears per invoice.
      let trustAllocated = 0n;
      let regularAllocated = 0n;
      if (resolvedAllocations.length > 0) {
        const allocInvs = await tx.invoice.findMany({
          where: { tenantId: auth.tenantId!, id: { in: resolvedAllocations.map((a) => a.invoiceId) } },
          select: { id: true, arising: true },
        });
        const arisingById = new Map(allocInvs.map((i) => [i.id, i.arising]));
        for (const a of resolvedAllocations) {
          if (arisingById.get(a.invoiceId) === 'TRUST_ACTIVATION') trustAllocated += a.amountMinor;
          else regularAllocated += a.amountMinor;
        }
      }
      const isTrustCollection = trustAllocated > 0n && Boolean(input.partnerId);

      const journalLines = [];
      if (isTrustCollection && regularAllocated === 0n && surplus === 0n) {
        journalLines.push({
          accountCode: '1200',
          debitMinor: input.amountMinor,
          creditMinor: 0n,
          partnerId: input.partnerId!,
          subscriberId: sub.id,
          memo: `Trust arrears collected (${receiptNumber})`,
        });
      } else {
        if (trustAllocated > 0n && input.partnerId) {
          journalLines.push({
            accountCode: '1200',
            debitMinor: trustAllocated,
            creditMinor: 0n,
            partnerId: input.partnerId,
            subscriberId: sub.id,
            memo: `Trust arrears collected (${receiptNumber})`,
          });
        }
        const cashDebit = input.amountMinor - (input.partnerId ? trustAllocated : 0n);
        if (cashDebit > 0n) {
          journalLines.push({
            accountCode: '1000',
            debitMinor: cashDebit,
            creditMinor: 0n,
            subscriberId: sub.id,
            memo: `${input.method} payment (${receiptNumber})`,
          });
        }
      }
      if (totalAllocated > 0n) {
        journalLines.push({
          accountCode: '1100',
          debitMinor: 0n,
          creditMinor: totalAllocated,
          subscriberId: sub.id,
          partnerId: input.partnerId ?? null,
          memo: `Applied to invoice(s) (${receiptNumber})`,
        });
      }
      if (surplus > 0n) {
        journalLines.push({
          accountCode: '2100',
          debitMinor: 0n,
          creditMinor: surplus,
          subscriberId: sub.id,
          memo: `Customer credit surplus (${receiptNumber})`,
        });
      }

      const { entry } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? sub.branchId ?? null,
        postingDate: paymentDate,
        sourceType: isTrustCollection ? 'TRUST_COLLECTION' : 'PAYMENT',
        postingKey: `pay:${input.idempotencyKey}`,
        currency: input.currency,
        description: `Payment ${receiptNumber} from ${sub.displayName}`,
        lines: journalLines,
        actorUserId: auth.userId,
      });

      let effectiveCollectorUserId = auth.userId;
      if (input.collectorUserId && input.collectorUserId !== auth.userId) {
        if (!auth.isPlatformOwner && !auth.currentPermissions.has('identity.user.read')) {
          throw Errors.forbidden(
            'COLLECTOR_ASSIGN_FORBIDDEN',
            'You can only record payments under your own name.',
          );
        }
        const collectorMembership = await tx.userMembership.findFirst({
          where: { tenantId: auth.tenantId!, userId: input.collectorUserId, status: 'ACTIVE' },
          select: { userId: true },
        });
        if (!collectorMembership) {
          throw Errors.notFound('COLLECTOR_NOT_FOUND', 'Selected staff member was not found.');
        }
        effectiveCollectorUserId = collectorMembership.userId;
      }

      const payment = await tx.payment.create({
        data: {
          tenantId: auth.tenantId!,
          receiptNumber,
          idempotencyKey: input.idempotencyKey,
          subscriberId: sub.id,
          partnerId: input.partnerId ?? null,
          method: input.method,
          amountMinor: input.amountMinor,
          currency: input.currency,
          payerName: input.payerName ?? sub.displayName,
          collectorUserId: effectiveCollectorUserId,
          reference: input.reference ?? null,
          evidenceFileId: input.evidenceFileId ?? null,
          status: 'SUCCEEDED',
          paymentDate,
          postedJournalId: entry.id,
          allocations: {
            create: resolvedAllocations.map((a) => ({
              tenantId: auth.tenantId!,
              invoiceId: a.invoiceId,
              amountMinor: a.amountMinor,
              allocationStrategy: input.allocationStrategy,
            })),
          },
        },
        include: { allocations: true, custody: true },
      });

      // Update derived invoice statuses (NEVER hand-typed!)
      for (const a of resolvedAllocations) {
        const inv = await tx.invoice.findFirst({
          where: { id: a.invoiceId, tenantId: auth.tenantId! },
          include: { allocations: { select: { amountMinor: true } } },
        });
        if (!inv) continue;
        const paidTotal = inv.allocations.reduce((s, x) => s + x.amountMinor, 0n);
        const nextStatus = paidTotal >= inv.totalAmountMinor ? 'PAID' : 'PARTIALLY_PAID';
        await tx.invoice.update({ where: { id: inv.id }, data: { status: nextStatus } });
      }

      // Surplus auto-routes to customer account credit liability
      if (surplus > 0n) {
        await tx.customerCreditLine.create({
          data: {
            tenantId: auth.tenantId!,
            subscriberId: sub.id,
            amountMinor: surplus,
            currency: input.currency,
            sourceType: 'PAYMENT_SURPLUS',
            sourceId: payment.id,
            description: `Overpayment surplus from ${receiptNumber}`,
          },
        });
      }

      // J7: Cash payments create staff custody record in PENDING_HANDOVER (C-24)
      let custody = null;
      if (input.method === 'CASH') {
        custody = await tx.staffCashCustody.create({
          data: {
            tenantId: auth.tenantId!,
            paymentId: payment.id,
            collectorUserId: effectiveCollectorUserId,
            amountMinor: input.amountMinor,
            currency: input.currency,
            status: 'PENDING_HANDOVER',
          },
        });
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'payment.recorded',
        resourceType: 'payment',
        resourceId: payment.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          receiptNumber,
          amountMinor: input.amountMinor.toString(),
          totalAllocatedMinor: totalAllocated.toString(),
          surplusCreditMinor: surplus.toString(),
          isTrustCollection,
          strategy: input.allocationStrategy,
        },
      });

      return {
        data: {
          ...this.serializePayment({ ...payment, custody }),
          idempotentReplay: false,
          surplusCreditMinor: surplus.toString(),
          walletMovement: '0',
        },
      };
    });
  }

  async listPayments(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      let scopedSubIds: string[] | null = null;
      if (auth.branchId || auth.partnerScopeIds) {
        const subs = await tx.subscriber.findMany({
          where: {
            tenantId: auth.tenantId!,
            ...(auth.branchId ? { branchId: auth.branchId } : {}),
            ...(auth.partnerScopeIds ? { partnerRef: { in: auth.partnerScopeIds } } : {}),
          },
          select: { id: true },
        });
        scopedSubIds = subs.map((s) => s.id);
      }
      const rows = await tx.payment.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(scopedSubIds !== null ? { subscriberId: { in: scopedSubIds } } : {}),
        },
        include: { allocations: true, custody: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return { data: rows.map((p) => this.serializePayment(p)) };
    });
  }

  // --- J7: Staff Cash Handover (separation of duties!) ---

  async listHandovers(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      let scopedSubIds: string[] | null = null;
      if (auth.branchId || auth.partnerScopeIds) {
        const subs = await tx.subscriber.findMany({
          where: {
            tenantId: auth.tenantId!,
            ...(auth.branchId ? { branchId: auth.branchId } : {}),
            ...(auth.partnerScopeIds ? { partnerRef: { in: auth.partnerScopeIds } } : {}),
          },
          select: { id: true },
        });
        scopedSubIds = subs.map((s) => s.id);
      }
      const rows = await tx.staffCashCustody.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(scopedSubIds !== null ? { payment: { subscriberId: { in: scopedSubIds } } } : {}),
        },
        include: { payment: { select: { receiptNumber: true, paymentDate: true, subscriberId: true } } },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 100,
      });
      return {
        data: rows.map((c) => ({
          id: c.id,
          paymentId: c.paymentId,
          receiptNumber: c.payment.receiptNumber,
          collectorUserId: c.collectorUserId,
          amountMinor: c.amountMinor.toString(),
          handedOverMinor: c.handedOverMinor.toString(),
          discrepancyMinor: c.discrepancyMinor.toString(),
          discrepancyReason: c.discrepancyReason,
          currency: c.currency,
          status: c.status,
          confirmedByUserId: c.confirmedByUserId,
          confirmedAt: c.confirmedAt?.toISOString() ?? null,
          createdAt: c.createdAt.toISOString(),
        })),
      };
    });
  }

  async confirmHandover(auth: AuthContext, custodyId: string, input: z.infer<typeof confirmHandoverSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const custody = await tx.staffCashCustody.findFirst({ where: { id: custodyId, tenantId: auth.tenantId! } });
      if (!custody) throw Errors.notFound('CUSTODY_NOT_FOUND', 'Cash custody record not found.');
      if (custody.status === 'CONFIRMED' || custody.status === 'REVERSED') {
        throw Errors.conflict('CUSTODY_FINALIZED', `Cash custody record is already ${custody.status}.`);
      }

      // C-24 / WS-CASH: Staff self-confirm strictly blocked (separation of duties!)
      if (custody.collectorUserId === auth.userId) {
        throw Errors.forbidden(
          'SELF_HANDOVER_FORBIDDEN',
          'You cannot confirm your own cash handover. Another authorized user must verify it.',
        );
      }

      if (input.handedOverMinor > custody.amountMinor) {
        throw Errors.validation(
          `Handed-over amount (${input.handedOverMinor}) cannot exceed recorded amount (${custody.amountMinor}).`,
        );
      }
      const diff = custody.amountMinor - input.handedOverMinor;
      if (diff !== 0n && !input.discrepancyReason?.trim()) {
        throw Errors.validation('A discrepancy reason is required when handed-over amount differs from recorded amount.');
      }
      const nextStatus = diff === 0n ? 'CONFIRMED' : input.handedOverMinor === 0n ? 'DISCREPANCY' : 'PARTIAL';

      const updated = await tx.staffCashCustody.update({
        where: { id: custody.id },
        data: {
          handedOverMinor: input.handedOverMinor,
          discrepancyMinor: diff,
          discrepancyReason: input.discrepancyReason?.trim() || null,
          status: nextStatus,
          confirmedByUserId: auth.userId,
          confirmedAt: new Date(),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'cash_handover.confirmed',
        resourceType: 'staff_cash_custody',
        resourceId: custody.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          status: nextStatus,
          recordedMinor: custody.amountMinor.toString(),
          handedOverMinor: input.handedOverMinor.toString(),
          discrepancyMinor: diff.toString(),
          reason: input.discrepancyReason ?? null,
        },
      });
      return {
        data: {
          id: updated.id,
          status: updated.status,
          amountMinor: updated.amountMinor.toString(),
          handedOverMinor: updated.handedOverMinor.toString(),
          discrepancyMinor: updated.discrepancyMinor.toString(),
          discrepancyReason: updated.discrepancyReason,
        },
      };
    });
  }

  // --- J3: Wallet Operations with Deterministic Locking, 2h Pending & IOU Auto-Repay ---

  private async lockWalletsTx(tx: Prisma.TransactionClient, tenantId: string, partnerIds: string[]) {
    const sorted = Array.from(new Set(partnerIds)).sort();
    const wallets = [];
    for (const pid of sorted) {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          partner_id: string;
          currency: string;
          available_balance_minor: bigint;
          pending_balance_minor: bigint;
          held_balance_minor: bigint;
          iou_balance_minor: bigint;
          iou_cap_minor: bigint;
          loan_balance_minor: bigint;
        }>
      >`SELECT id, partner_id, currency, available_balance_minor, pending_balance_minor, held_balance_minor, iou_balance_minor, iou_cap_minor, loan_balance_minor
        FROM partner_wallets
        WHERE tenant_id = ${tenantId}::uuid AND partner_id = ${pid}::uuid
        FOR UPDATE`;
      if (!rows[0]) throw Errors.notFound('WALLET_NOT_FOUND', `Wallet for partner ${pid} not found.`);
      wallets.push(rows[0]);
    }
    return new Map(wallets.map((w) => [w.partner_id, w]));
  }

  async depositWallet(auth: AuthContext, partnerId: string, input: z.infer<typeof walletAmountSchema>) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot access a wallet outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId! },
        select: { id: true, name: true, tier: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      if (partner.tier !== 'FRANCHISE') {
        throw Errors.conflict(
          'DIRECT_DEPOSIT_ONLY_FOR_FRANCHISE',
          'Only Franchises can receive direct ISP deposits. Fund Dealers and Sub-Dealers by transferring from their parent partner wallet.',
        );
      }
      const locked = await this.lockWalletsTx(tx, auth.tenantId!, [partnerId]);
      const wallet = locked.get(partnerId)!;
      const { entry, idempotentReplay } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'WALLET_DEPOSIT',
        sourceId: partnerId,
        postingKey: `wdep:${input.idempotencyKey}`,
        currency: wallet.currency,
        description: input.description ?? 'Partner cash deposit (1:1)',
        lines: [
          { accountCode: '1000', debitMinor: input.amountMinor, creditMinor: 0n, partnerId, memo: 'Cash deposit' },
          { accountCode: '2000', debitMinor: 0n, creditMinor: input.amountMinor, partnerId, memo: 'Wallet liability' },
        ],
        actorUserId: auth.userId,
      });
      if (idempotentReplay) return { data: { idempotentReplay: true, journalId: entry.id } };

      // Auto-repay any outstanding IOU balance first (C-17 / WS-RATE-004)
      const iouRepay = wallet.iou_balance_minor < input.amountMinor ? wallet.iou_balance_minor : input.amountMinor;
      const creditToAvailable = input.amountMinor - iouRepay;

      const updated = await tx.partnerWallet.update({
        where: { id: wallet.id },
        data: {
          availableBalanceMinor: { increment: creditToAvailable },
          iouBalanceMinor: { decrement: iouRepay },
          version: { increment: 1 },
        },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: wallet.id,
          entryGroupId: entry.id,
          lineType: 'DEPOSIT',
          amountMinor: input.amountMinor,
          currency: wallet.currency,
          sourceEventKey: `wdep:${input.idempotencyKey}`,
          description: input.description ?? 'Cash deposit',
        },
      });
      if (iouRepay > 0n) {
        await tx.walletJournalLine.create({
          data: {
            tenantId: auth.tenantId!,
            walletId: wallet.id,
            entryGroupId: entry.id,
            lineType: 'IOU_REPAYMENT',
            amountMinor: -iouRepay,
            currency: wallet.currency,
            sourceEventKey: `wdep:${input.idempotencyKey}:iou`,
            description: `Auto-repaid IOU balance from deposit`,
          },
        });
      }
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.deposited',
        resourceType: 'partner_wallet',
        resourceId: wallet.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { partnerId, amountMinor: input.amountMinor.toString(), iouRepaidMinor: iouRepay.toString() },
      });
      return {
        data: {
          idempotentReplay: false,
          journalId: entry.id,
          iouRepaidMinor: iouRepay.toString(),
          availableBalanceMinor: updated.availableBalanceMinor.toString(),
          iouBalanceMinor: updated.iouBalanceMinor.toString(),
        },
      };
    });
  }

  async adminCreditWallet(auth: AuthContext, partnerId: string, input: z.infer<typeof walletAmountSchema>) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot access a wallet outside your partner hierarchy.');
    }
    const kind = input.creditKind ?? 'PROMO';
    const debitAccount = kind === 'LOAN' ? '1150' : '5100';
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId! },
        select: { id: true, name: true, tier: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      if (partner.tier !== 'FRANCHISE') {
        throw Errors.conflict(
          'DIRECT_CREDIT_ONLY_FOR_FRANCHISE',
          'Only Franchises can receive direct ISP loan/promo credits. Fund Dealers and Sub-Dealers by transferring from their parent partner wallet.',
        );
      }
      const locked = await this.lockWalletsTx(tx, auth.tenantId!, [partnerId]);
      const wallet = locked.get(partnerId)!;
      const { entry, idempotentReplay } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: kind === 'LOAN' ? 'ADMIN_LOAN' : 'ADMIN_PROMO',
        sourceId: partnerId,
        postingKey: `wcred:${input.idempotencyKey}`,
        currency: wallet.currency,
        description: input.description ?? `Admin ${kind.toLowerCase()} credit`,
        lines: [
          { accountCode: debitAccount, debitMinor: input.amountMinor, creditMinor: 0n, partnerId, memo: `Admin ${kind}` },
          { accountCode: '2000', debitMinor: 0n, creditMinor: input.amountMinor, partnerId, memo: 'Wallet credit' },
        ],
        actorUserId: auth.userId,
      });
      if (idempotentReplay) return { data: { idempotentReplay: true, journalId: entry.id } };

      const updated = await tx.partnerWallet.update({
        where: { id: wallet.id },
        data: {
          availableBalanceMinor: { increment: input.amountMinor },
          ...(kind === 'LOAN' ? { loanBalanceMinor: { increment: input.amountMinor } } : {}),
          version: { increment: 1 },
        },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: wallet.id,
          entryGroupId: entry.id,
          lineType: kind === 'LOAN' ? 'LOAN' : 'PROMO',
          amountMinor: input.amountMinor,
          currency: wallet.currency,
          sourceEventKey: `wcred:${input.idempotencyKey}`,
          description: input.description ?? `Admin ${kind} credit`,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.admin_credited',
        resourceType: 'partner_wallet',
        resourceId: wallet.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { partnerId, kind, amountMinor: input.amountMinor.toString() },
      });
      return {
        data: {
          idempotentReplay: false,
          journalId: entry.id,
          availableBalanceMinor: updated.availableBalanceMinor.toString(),
          loanBalanceMinor: updated.loanBalanceMinor.toString(),
        },
      };
    });
  }

  async transferWallet(auth: AuthContext, fromPartnerId: string, input: z.infer<typeof walletTransferSchema>) {
    if (fromPartnerId === input.toPartnerId) throw Errors.validation('Cannot transfer to the same wallet.');
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(fromPartnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You can only transfer from your own partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const [senderPartner, receiverPartner] = await Promise.all([
        tx.partner.findFirst({
          where: { id: fromPartnerId, tenantId: auth.tenantId! },
          select: { id: true, name: true, tier: true },
        }),
        tx.partner.findFirst({
          where: { id: input.toPartnerId, tenantId: auth.tenantId! },
          select: { id: true, name: true, tier: true, parentPartnerId: true },
        }),
      ]);
      if (!senderPartner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Sender partner not found.');
      if (!receiverPartner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Receiver partner not found.');
      if (receiverPartner.parentPartnerId !== fromPartnerId) {
        throw Errors.conflict(
          'TRANSFER_MUST_BE_DIRECT_CHILD',
          `Strict Cascade rule: funds can only be transferred from a parent to its direct child (Franchise → Dealer, Dealer → Sub-Dealer). "${receiverPartner.name}" is not a direct child of "${senderPartner.name}".`,
        );
      }

      // Deterministic ascending lock order prevents deadlocks (WS-WAL-003)
      const locked = await this.lockWalletsTx(tx, auth.tenantId!, [fromPartnerId, input.toPartnerId]);
      const src = locked.get(fromPartnerId)!;
      const dst = locked.get(input.toPartnerId)!;
      if (src.currency !== dst.currency) {
        throw Errors.conflict(
          'CURRENCY_MISMATCH',
          `Cannot transfer between wallets in different currencies (${src.currency} vs ${dst.currency}).`,
        );
      }

      const existing = await tx.journalEntry.findUnique({
        where: { tenantId_postingKey: { tenantId: auth.tenantId!, postingKey: `wtr:${input.idempotencyKey}` } },
      });
      if (existing) return { data: { idempotentReplay: true, journalId: existing.id } };

      if (src.available_balance_minor < input.amountMinor) {
        throw Errors.conflict('INSUFFICIENT_WALLET_BALANCE', 'Sender wallet has insufficient available balance.');
      }

      const { entry } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'WALLET_TRANSFER',
        postingKey: `wtr:${input.idempotencyKey}`,
        currency: src.currency,
        description: input.description ?? 'Downstream wallet transfer',
        lines: [
          { accountCode: '2000', debitMinor: input.amountMinor, creditMinor: 0n, partnerId: fromPartnerId, memo: 'Transfer out' },
          { accountCode: '2000', debitMinor: 0n, creditMinor: input.amountMinor, partnerId: input.toPartnerId, memo: 'Transfer in' },
        ],
        actorUserId: auth.userId,
      });

      await tx.partnerWallet.update({
        where: { id: src.id },
        data: { availableBalanceMinor: { decrement: input.amountMinor }, version: { increment: 1 } },
      });
      await tx.partnerWallet.update({
        where: { id: dst.id },
        data: { availableBalanceMinor: { increment: input.amountMinor }, version: { increment: 1 } },
      });
      await tx.walletJournalLine.createMany({
        data: [
          {
            tenantId: auth.tenantId!,
            walletId: src.id,
            entryGroupId: entry.id,
            lineType: 'TRANSFER',
            amountMinor: -input.amountMinor,
            currency: src.currency,
            sourceEventKey: `wtr:${input.idempotencyKey}:out`,
            description: 'Downstream transfer sent',
          },
          {
            tenantId: auth.tenantId!,
            walletId: dst.id,
            entryGroupId: entry.id,
            lineType: 'TRANSFER',
            amountMinor: input.amountMinor,
            currency: dst.currency,
            sourceEventKey: `wtr:${input.idempotencyKey}:in`,
            description: 'Upstream transfer received',
          },
        ],
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.transferred',
        resourceType: 'partner_wallet',
        resourceId: src.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { fromPartnerId, toPartnerId: input.toPartnerId, amountMinor: input.amountMinor.toString(), currency: src.currency },
      });
      return { data: { idempotentReplay: false, journalId: entry.id } };
    });
  }

  async withdrawWallet(auth: AuthContext, partnerId: string, input: z.infer<typeof walletAmountSchema>) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot withdraw from a wallet outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId! },
        select: { id: true, name: true, tier: true, parentPartnerId: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const isUpwardReturn = partner.tier !== 'FRANCHISE';
      if (isUpwardReturn && !partner.parentPartnerId) {
        throw Errors.conflict('PARTNER_PARENT_MISSING', 'This partner has no parent partner to return funds to.');
      }

      const lockIds = isUpwardReturn ? [partnerId, partner.parentPartnerId!] : [partnerId];
      const locked = await this.lockWalletsTx(tx, auth.tenantId!, lockIds);
      const wallet = locked.get(partnerId)!;
      if (wallet.iou_balance_minor > 0n) {
        throw Errors.conflict(
          'WITHDRAWAL_BLOCKED_BY_IOU',
          `Withdrawals are blocked while an IOU clawback balance (${wallet.iou_balance_minor}) is outstanding.`,
        );
      }
      if (wallet.available_balance_minor < input.amountMinor) {
        throw Errors.conflict('INSUFFICIENT_WALLET_BALANCE', 'Insufficient available balance for withdrawal.');
      }
      const maxWithdrawable = wallet.available_balance_minor - wallet.loan_balance_minor;
      if (wallet.loan_balance_minor > 0n && input.amountMinor > maxWithdrawable) {
        throw Errors.conflict(
          'WITHDRAWAL_BLOCKED_BY_LOAN',
          `Cannot withdraw below the tagged loan balance (${wallet.loan_balance_minor}). Maximum withdrawable amount is ${maxWithdrawable > 0n ? maxWithdrawable : 0n}.`,
        );
      }

      if (isUpwardReturn) {
        const parentWallet = locked.get(partner.parentPartnerId!)!;
        if (parentWallet.currency !== wallet.currency) {
          throw Errors.conflict(
            'CURRENCY_MISMATCH',
            `Cannot return funds between wallets in different currencies (${wallet.currency} vs ${parentWallet.currency}).`,
          );
        }
        const { entry, idempotentReplay } = await this.ledger.postJournalTx(tx, {
          tenantId: auth.tenantId!,
          branchId: auth.branchId ?? null,
          postingDate: new Date(),
          sourceType: 'WALLET_WITHDRAWAL',
          sourceId: partnerId,
          postingKey: `wwd:${input.idempotencyKey}`,
          currency: wallet.currency,
          description: input.description ?? `Upward withdrawal returned to parent wallet`,
          lines: [
            { accountCode: '2000', debitMinor: input.amountMinor, creditMinor: 0n, partnerId, memo: 'Upward withdrawal out' },
            { accountCode: '2000', debitMinor: 0n, creditMinor: input.amountMinor, partnerId: partner.parentPartnerId!, memo: 'Upward withdrawal received' },
          ],
          actorUserId: auth.userId,
        });
        if (idempotentReplay) return { data: { idempotentReplay: true, journalId: entry.id } };

        const updatedChild = await tx.partnerWallet.update({
          where: { id: wallet.id },
          data: { availableBalanceMinor: { decrement: input.amountMinor }, version: { increment: 1 } },
        });
        await tx.partnerWallet.update({
          where: { id: parentWallet.id },
          data: { availableBalanceMinor: { increment: input.amountMinor }, version: { increment: 1 } },
        });
        await tx.walletJournalLine.createMany({
          data: [
            {
              tenantId: auth.tenantId!,
              walletId: wallet.id,
              entryGroupId: entry.id,
              lineType: 'RETURN_TO_PARENT',
              amountMinor: -input.amountMinor,
              currency: wallet.currency,
              sourceEventKey: `wwd:${input.idempotencyKey}:out`,
              description: input.description
                ? `Withdrawal to parent: ${input.description}`
                : 'Withdrawal returned to parent wallet',
            },
            {
              tenantId: auth.tenantId!,
              walletId: parentWallet.id,
              entryGroupId: entry.id,
              lineType: 'RETURN_TO_PARENT',
              amountMinor: input.amountMinor,
              currency: wallet.currency,
              sourceEventKey: `wwd:${input.idempotencyKey}:in`,
              description: input.description
                ? `Returned from ${partner.name}: ${input.description}`
                : `Returned from ${partner.name}`,
            },
          ],
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'wallet.withdrawn_to_parent',
          resourceType: 'partner_wallet',
          resourceId: wallet.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            partnerId,
            toParentPartnerId: partner.parentPartnerId,
            amountMinor: input.amountMinor.toString(),
            currency: wallet.currency,
          },
        });
        return {
          data: {
            idempotentReplay: false,
            journalId: entry.id,
            returnedToParentPartnerId: partner.parentPartnerId,
            availableBalanceMinor: updatedChild.availableBalanceMinor.toString(),
          },
        };
      }

      const { entry, idempotentReplay } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'WALLET_WITHDRAWAL',
        sourceId: partnerId,
        postingKey: `wwd:${input.idempotencyKey}`,
        currency: wallet.currency,
        description: input.description ?? 'Franchise settlement payout to ISP',
        lines: [
          { accountCode: '2000', debitMinor: input.amountMinor, creditMinor: 0n, partnerId, memo: 'Payout' },
          { accountCode: '1000', debitMinor: 0n, creditMinor: input.amountMinor, partnerId, memo: 'Cash payout' },
        ],
        actorUserId: auth.userId,
      });
      if (idempotentReplay) return { data: { idempotentReplay: true, journalId: entry.id } };

      const updated = await tx.partnerWallet.update({
        where: { id: wallet.id },
        data: { availableBalanceMinor: { decrement: input.amountMinor }, version: { increment: 1 } },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: wallet.id,
          entryGroupId: entry.id,
          lineType: 'WITHDRAWAL',
          amountMinor: -input.amountMinor,
          currency: wallet.currency,
          sourceEventKey: `wwd:${input.idempotencyKey}`,
          description: input.description ? `Withdrawal to ISP: ${input.description}` : 'Withdrawal: Franchise settlement payout to ISP',
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.withdrawn',
        resourceType: 'partner_wallet',
        resourceId: wallet.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { partnerId, amountMinor: input.amountMinor.toString(), currency: wallet.currency },
      });
      return { data: { idempotentReplay: false, journalId: entry.id, availableBalanceMinor: updated.availableBalanceMinor.toString() } };
    });
  }

  async holdWallet(auth: AuthContext, partnerId: string, input: z.infer<typeof walletAmountSchema>) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot access a wallet outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sourceEventKey = `whold:${input.idempotencyKey}`;
      const existing = await tx.walletJournalLine.findUnique({
        where: { tenantId_sourceEventKey: { tenantId: auth.tenantId!, sourceEventKey } },
      });
      if (existing) return { data: { idempotentReplay: true, entryGroupId: existing.entryGroupId } };

      const locked = await this.lockWalletsTx(tx, auth.tenantId!, [partnerId]);
      const wallet = locked.get(partnerId)!;
      if (wallet.available_balance_minor < input.amountMinor) {
        throw Errors.conflict('INSUFFICIENT_WALLET_BALANCE', 'Insufficient available balance to place hold.');
      }

      const entryGroupId = randomUUID();
      const updated = await tx.partnerWallet.update({
        where: { id: wallet.id },
        data: {
          availableBalanceMinor: { decrement: input.amountMinor },
          heldBalanceMinor: { increment: input.amountMinor },
          version: { increment: 1 },
        },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: wallet.id,
          entryGroupId,
          lineType: 'HOLD',
          amountMinor: input.amountMinor,
          currency: wallet.currency,
          sourceEventKey,
          description: input.description ?? 'Funds placed on hold',
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.held',
        resourceType: 'partner_wallet',
        resourceId: wallet.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { partnerId, amountMinor: input.amountMinor.toString(), currency: wallet.currency },
      });
      return {
        data: {
          idempotentReplay: false,
          entryGroupId,
          availableBalanceMinor: updated.availableBalanceMinor.toString(),
          heldBalanceMinor: updated.heldBalanceMinor.toString(),
        },
      };
    });
  }

  async releaseHoldWallet(auth: AuthContext, partnerId: string, input: z.infer<typeof walletAmountSchema>) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot access a wallet outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sourceEventKey = `wrel:${input.idempotencyKey}`;
      const existing = await tx.walletJournalLine.findUnique({
        where: { tenantId_sourceEventKey: { tenantId: auth.tenantId!, sourceEventKey } },
      });
      if (existing) return { data: { idempotentReplay: true, entryGroupId: existing.entryGroupId } };

      const locked = await this.lockWalletsTx(tx, auth.tenantId!, [partnerId]);
      const wallet = locked.get(partnerId)!;
      if (wallet.held_balance_minor < input.amountMinor) {
        throw Errors.conflict('INSUFFICIENT_HELD_BALANCE', 'Requested release exceeds currently held balance.');
      }

      const entryGroupId = randomUUID();
      const updated = await tx.partnerWallet.update({
        where: { id: wallet.id },
        data: {
          heldBalanceMinor: { decrement: input.amountMinor },
          availableBalanceMinor: { increment: input.amountMinor },
          version: { increment: 1 },
        },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: wallet.id,
          entryGroupId,
          lineType: 'RELEASE',
          amountMinor: input.amountMinor,
          currency: wallet.currency,
          sourceEventKey,
          description: input.description ?? 'Held funds released to available balance',
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.hold_released',
        resourceType: 'partner_wallet',
        resourceId: wallet.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { partnerId, amountMinor: input.amountMinor.toString(), currency: wallet.currency },
      });
      return {
        data: {
          idempotentReplay: false,
          entryGroupId,
          availableBalanceMinor: updated.availableBalanceMinor.toString(),
          heldBalanceMinor: updated.heldBalanceMinor.toString(),
        },
      };
    });
  }

  async repayLoanWallet(auth: AuthContext, partnerId: string, input: z.infer<typeof walletAmountSchema>) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot access a wallet outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const locked = await this.lockWalletsTx(tx, auth.tenantId!, [partnerId]);
      const wallet = locked.get(partnerId)!;
      if (wallet.loan_balance_minor <= 0n) {
        throw Errors.conflict('NO_OUTSTANDING_LOAN', 'This wallet has no outstanding loan balance to repay.');
      }
      if (input.amountMinor > wallet.loan_balance_minor) {
        throw Errors.conflict(
          'REPAYMENT_EXCEEDS_LOAN',
          `Repayment (${input.amountMinor}) exceeds outstanding loan balance (${wallet.loan_balance_minor}).`,
        );
      }
      if (wallet.available_balance_minor < input.amountMinor) {
        throw Errors.conflict('INSUFFICIENT_WALLET_BALANCE', 'Insufficient available balance to repay loan.');
      }

      const { entry, idempotentReplay } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'LOAN_REPAYMENT',
        sourceId: partnerId,
        postingKey: `wloan:${input.idempotencyKey}`,
        currency: wallet.currency,
        description: input.description ?? 'Partner loan repayment',
        lines: [
          { accountCode: '2000', debitMinor: input.amountMinor, creditMinor: 0n, partnerId, memo: 'Loan repayment debit' },
          { accountCode: '1150', debitMinor: 0n, creditMinor: input.amountMinor, partnerId, memo: 'Loan receivable settled' },
        ],
        actorUserId: auth.userId,
      });
      if (idempotentReplay) return { data: { idempotentReplay: true, journalId: entry.id } };

      const updated = await tx.partnerWallet.update({
        where: { id: wallet.id },
        data: {
          availableBalanceMinor: { decrement: input.amountMinor },
          loanBalanceMinor: { decrement: input.amountMinor },
          version: { increment: 1 },
        },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: wallet.id,
          entryGroupId: entry.id,
          lineType: 'LOAN_REPAYMENT',
          amountMinor: -input.amountMinor,
          currency: wallet.currency,
          sourceEventKey: `wloan:${input.idempotencyKey}`,
          description: input.description ?? 'Partner loan repayment',
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'wallet.loan_repaid',
        resourceType: 'partner_wallet',
        resourceId: wallet.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { partnerId, amountMinor: input.amountMinor.toString(), currency: wallet.currency },
      });
      return {
        data: {
          idempotentReplay: false,
          journalId: entry.id,
          availableBalanceMinor: updated.availableBalanceMinor.toString(),
          loanBalanceMinor: updated.loanBalanceMinor.toString(),
        },
      };
    });
  }

  async releasePendingMargins(auth: AuthContext, batchSize = 200) {
    const now = new Date();
    const limit = Math.min(Math.max(1, batchSize), 500);
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const matured = await tx.$queryRaw<
        Array<{
          id: string;
          wallet_id: string;
          entry_group_id: string;
          amount_minor: bigint;
          currency: string;
        }>
      >`
        SELECT id, wallet_id, entry_group_id, amount_minor, currency
        FROM "wallet_journal_lines"
        WHERE "tenant_id" = ${auth.tenantId!}::uuid
          AND "line_type" = 'MARGIN_CREDIT'
          AND "pending_until" IS NOT NULL
          AND "pending_until" <= ${now}
          AND "released_at" IS NULL
        ORDER BY "pending_until" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `;

      let releasedCount = 0;
      let releasedAmount = 0n;

      for (const line of matured) {
        const wallets = await tx.$queryRaw<Array<{ id: string; pending_balance_minor: bigint }>>`
          SELECT id, pending_balance_minor
          FROM "partner_wallets"
          WHERE "id" = ${line.wallet_id}::uuid AND "tenant_id" = ${auth.tenantId!}::uuid
          FOR UPDATE
        `;
        const wallet = wallets[0];
        if (!wallet) continue;

        const releaseAmt =
          wallet.pending_balance_minor < line.amount_minor
            ? wallet.pending_balance_minor
            : line.amount_minor;

        await tx.walletJournalLine.update({
          where: { id: line.id },
          data: { releasedAt: now },
        });

        if (releaseAmt <= 0n) continue;

        await tx.partnerWallet.update({
          where: { id: wallet.id },
          data: {
            pendingBalanceMinor: { decrement: releaseAmt },
            availableBalanceMinor: { increment: releaseAmt },
            version: { increment: 1 },
          },
        });

        const sourceEventKey = `mrel:${line.id}`;
        await tx.$executeRaw`
          INSERT INTO "wallet_journal_lines" (
            "id", "tenant_id", "wallet_id", "entry_group_id", "line_type",
            "amount_minor", "currency", "source_event_key", "description", "created_at"
          )
          VALUES (
            ${randomUUID()}::uuid,
            ${auth.tenantId!}::uuid,
            ${wallet.id}::uuid,
            ${line.entry_group_id}::uuid,
            'RELEASE',
            ${releaseAmt},
            ${line.currency},
            ${sourceEventKey},
            'Pending margin released to available balance',
            ${now}
          )
          ON CONFLICT ("tenant_id", "source_event_key") DO NOTHING
        `;

        releasedCount += 1;
        releasedAmount += releaseAmt;
      }

      if (releasedCount > 0) {
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'wallet.pending_margins_released',
          resourceType: 'partner_wallet',
          resourceId: auth.tenantId,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { releasedCount, releasedAmountMinor: releasedAmount.toString() },
        });
      }

      return { data: { releasedCount, releasedAmountMinor: releasedAmount.toString() } };
    });
  }

  async listWalletTransactions(
    auth: AuthContext,
    filter: { partnerId?: string; lineType?: string; limit?: number },
  ) {
    if (filter.partnerId && auth.partnerScopeIds && !auth.partnerScopeIds.includes(filter.partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'Cannot view wallet transactions outside your partner hierarchy.');
    }
    const take = Math.min(200, Math.max(1, filter.limit ?? 100));
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const wallets = await tx.partnerWallet.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(filter.partnerId
            ? { partnerId: filter.partnerId }
            : auth.partnerScopeIds
              ? { partnerId: { in: auth.partnerScopeIds } }
              : {}),
        },
        include: { partner: { select: { id: true, name: true, code: true, tier: true } } },
      });
      const walletMap = new Map(wallets.map((w) => [w.id, w.partner]));
      const walletIds = wallets.map((w) => w.id);
      if (walletIds.length === 0) return { data: [] };

      const validTypes = new Set([
        'DEPOSIT',
        'TRANSFER',
        'WHOLESALE_DEBIT',
        'MARGIN_CREDIT',
        'IOU_CHARGE',
        'IOU_REPAYMENT',
        'HOLD',
        'RELEASE',
        'REVERSAL',
        'ADJUSTMENT',
        'WITHDRAWAL',
        'RETURN_TO_PARENT',
        'LOAN',
        'PROMO',
        'LOAN_REPAYMENT',
      ]);
      const rows = await tx.walletJournalLine.findMany({
        where: {
          tenantId: auth.tenantId!,
          walletId: { in: walletIds },
          ...(filter.lineType && validTypes.has(filter.lineType) ? { lineType: filter.lineType as never } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take,
      });
      return {
        data: rows.map((r) => {
          const partner = walletMap.get(r.walletId) ?? null;
          return {
            id: r.id,
            walletId: r.walletId,
            partnerId: partner?.id ?? null,
            partnerName: partner?.name ?? 'Unknown',
            partnerCode: partner?.code ?? '',
            partnerTier: partner?.tier ?? '',
            lineType: r.lineType,
            amountMinor: r.amountMinor.toString(),
            currency: r.currency,
            description: r.description,
            createdAt: r.createdAt.toISOString(),
          };
        }),
      };
    });
  }

  // --- J4: Trust Activation (WS-TRUST-001..004, WS-T1, WS-T4, WS-T7) ---

  async trustActivate(auth: AuthContext, input: z.infer<typeof trustActivateSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      // Idempotency check
      const existingJrn = await tx.journalEntry.findUnique({
        where: { tenantId_postingKey: { tenantId: auth.tenantId!, postingKey: `trust:${input.idempotencyKey}` } },
      });
      if (existingJrn) {
        const inv = await tx.invoice.findFirst({ where: { wholesaleJournalId: existingJrn.id, tenantId: auth.tenantId! } });
        return { data: { idempotentReplay: true, journalId: existingJrn.id, invoiceId: inv?.id ?? null } };
      }

      const [allPartners, pkg, sub] = await Promise.all([
        tx.partner.findMany({ where: { tenantId: auth.tenantId! } }),
        tx.package.findFirst({
          where: { id: input.packageId, tenantId: auth.tenantId! },
          include: { versions: { orderBy: { versionNumber: 'desc' } } },
        }),
        tx.subscriber.findFirst({ where: { id: input.subscriberId, tenantId: auth.tenantId! } }),
      ]);
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
      if (sub.status === 'TERMINATED') {
        throw Errors.conflict('SUBSCRIBER_TERMINATED', 'Cannot trust-activate a terminated subscriber.');
      }
      if (auth.branchId && sub.branchId && sub.branchId !== auth.branchId) {
        throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'Subscriber belongs to a different branch.');
      }
      const byId = new Map(allPartners.map((p) => [p.id, p]));
      const activating = byId.get(input.partnerId);
      if (!activating) throw Errors.notFound('PARTNER_NOT_FOUND', 'Activating partner not found.');
      if (activating.status !== 'ACTIVE') {
        throw Errors.conflict('PARTNER_NOT_ACTIVE', `Partner "${activating.name}" is ${activating.status}.`);
      }

      // Build root -> activating chain and read effective rates
      const chainPartners: typeof allPartners = [];
      let cur: (typeof allPartners)[number] | undefined = activating;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        chainPartners.unshift(cur);
        cur = cur.parentPartnerId ? byId.get(cur.parentPartnerId) : undefined;
      }

      const now = new Date();
      const assignments = await tx.resellerPackageAssignment.findMany({
        where: {
          tenantId: auth.tenantId!,
          packageId: pkg.id,
          resellerRef: { in: chainPartners.map((p) => p.id) },
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      });
      const rateByPartner = new Map<string, bigint>();
      for (const a of assignments) {
        if (!rateByPartner.has(a.resellerRef)) rateByPartner.set(a.resellerRef, a.wholesaleMinor);
      }

      const chainNodes: WholesaleActivationChainNode[] = chainPartners.map((p) => {
        const rate = rateByPartner.get(p.id);
        if (rate === undefined) {
          throw Errors.conflict('MISSING_PARTNER_RATE', `Partner "${p.name}" has no wholesale rate assigned for package ${pkg.code}.`);
        }
        return { partnerId: p.id, wholesaleMinor: rate };
      });

      // Deterministic lock ordering across ALL wallets in the chain (WS-T7: no deadlocks!)
      const lockedWallets = await this.lockWalletsTx(
        tx,
        auth.tenantId!,
        chainNodes.map((n) => n.partnerId),
      );

      const calc = buildWholesaleActivationLines(chainNodes, sub.id);
      const actWallet = lockedWallets.get(activating.id)!;
      if (actWallet.available_balance_minor < calc.activatingDebitMinor) {
        throw Errors.conflict(
          'INSUFFICIENT_WALLET_BALANCE',
          `Insufficient wallet balance: need ${calc.activatingDebitMinor}, available ${actWallet.available_balance_minor}.`,
        );
      }

      const activeVer = pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0];
      // Resolve C-19 3-layer retail price: explicit override -> customer agreement -> reseller retail -> package standard
      const customerAgreement = await tx.customerPriceAgreement.findFirst({
        where: {
          tenantId: auth.tenantId!,
          subscriberRef: sub.id,
          packageId: pkg.id,
          effectiveFrom: { lte: now },
          AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] }],
        },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        select: { agreedRetailMinor: true },
      });
      const activatingAssign = assignments.find((a) => a.resellerRef === activating.id);
      const retailMinor =
        input.retailPriceMinor ??
        customerAgreement?.agreedRetailMinor ??
        activatingAssign?.resellerRetailMinor ??
        activeVer.standardRetailMinor;
      const dueDate = now.toISOString().slice(0, 10);

      // Neutral arrears warning (C-23: warn, never block)
      const [writtenOffCount, openArrearsCount] = await Promise.all([
        tx.invoice.count({
          where: { tenantId: auth.tenantId!, subscriberId: sub.id, status: 'WRITTEN_OFF' },
        }),
        tx.invoice.count({
          where: {
            tenantId: auth.tenantId!,
            subscriberId: sub.id,
            arising: 'TRUST_ACTIVATION',
            status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          },
        }),
      ]);
      const warning =
        writtenOffCount > 0 || openArrearsCount > 0
          ? `Notice: subscriber has ${openArrearsCount} open trust invoice(s) and ${writtenOffCount} written-off invoice(s).`
          : null;

      // Issue trust-funded arrears invoice (no AR journal for wholesale layer — kept cleanly separated per WS-WAL-001!)
      const invoice = await this.billing.createAndOptionallyIssueInvoiceTx(tx, auth, {
        subscriberId: sub.id,
        partnerId: activating.id,
        arising: 'TRUST_ACTIVATION',
        dueDate,
        notes: `Trust activation by ${activating.name}`,
        issueImmediately: true,
        lines: [
          {
            description: `${pkg.name} (trust activation)`,
            quantity: 1,
            unitPriceMinor: retailMinor,
            applicability: 'RECURRING',
          },
        ],
      });

      // Post wholesale journal (debit activating wallet, credit 4000, credit upstream margins as 2h PENDING)
      const { entry: wsJournal } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'TRUST_ACTIVATION_WHOLESALE',
        sourceId: invoice.id,
        postingKey: `trust:${input.idempotencyKey}`,
        currency: actWallet.currency,
        description: `Wholesale trust activation for ${sub.displayName} (${pkg.code})`,
        lines: calc.lines,
        actorUserId: auth.userId,
      });

      await tx.invoice.update({
        where: { id: invoice.id },
        data: { wholesaleJournalId: wsJournal.id, wholesaleCostMinor: calc.activatingDebitMinor },
      });

      // Apply wallet balance updates: activating debit, upstream margin credits land as PENDING for 2h (C-17)
      const pendingUntil = new Date(Date.now() + TWO_HOURS_MS);
      await tx.partnerWallet.update({
        where: { id: actWallet.id },
        data: { availableBalanceMinor: { decrement: calc.activatingDebitMinor }, version: { increment: 1 } },
      });
      await tx.walletJournalLine.create({
        data: {
          tenantId: auth.tenantId!,
          walletId: actWallet.id,
          entryGroupId: wsJournal.id,
          lineType: 'WHOLESALE_DEBIT',
          amountMinor: -calc.activatingDebitMinor,
          currency: actWallet.currency,
          sourceEventKey: `trust:${input.idempotencyKey}:debit`,
          description: `Trust activation (${invoice.invoiceNumber})`,
        },
      });

      for (const m of calc.margins) {
        const upWallet = lockedWallets.get(m.partnerId)!;
        await tx.partnerWallet.update({
          where: { id: upWallet.id },
          data: { pendingBalanceMinor: { increment: m.marginMinor }, version: { increment: 1 } },
        });
        await tx.walletJournalLine.create({
          data: {
            tenantId: auth.tenantId!,
            walletId: upWallet.id,
            entryGroupId: wsJournal.id,
            lineType: 'MARGIN_CREDIT',
            amountMinor: m.marginMinor,
            currency: upWallet.currency,
            pendingUntil,
            sourceEventKey: `trust:${input.idempotencyKey}:margin:${m.partnerId}`,
            description: `Pending 2h margin (${invoice.invoiceNumber})`,
          },
        });
      }

      if (input.noticeId) {
        await tx.renewalNotice.updateMany({
          where: { id: input.noticeId, tenantId: auth.tenantId! },
          data: { status: 'CONVERTED', convertedInvoiceId: invoice.id },
        });
      }

      // Activate/extend matching subscriber service so CRM state stays in sync with trust activation (WS-TRUST-001)
      const svc = await tx.subscriberService.findFirst({
        where: { tenantId: auth.tenantId!, subscriberId: sub.id, packageId: pkg.id, status: { not: 'TERMINATED' } },
        orderBy: { createdAt: 'desc' },
      });
      const periodStart = now;
      const periodEnd = new Date(now.getTime() + 30 * 86_400_000);
      if (svc) {
        const prevState = svc.status;
        await tx.subscriberService.update({
          where: { id: svc.id },
          data: {
            status: 'ACTIVE',
            provisionStatus: 'QUEUED',
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
          },
        });
        await tx.serviceStateHistory.create({
          data: {
            tenantId: auth.tenantId!,
            serviceId: svc.id,
            command: 'MARK_PROVISIONED',
            fromState: prevState,
            toState: 'ACTIVE',
            reason: `Trust activated (${invoice.invoiceNumber}) by ${activating.name}`,
            actorUserId: auth.userId,
          },
        });
      }

      // Queue provisioning event via outbox (NO RADIUS call inside DB transaction! WS-WAL-004)
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'invoice',
        aggregateId: invoice.id,
        type: 'network.provisioning_requested',
        dedupeKey: `prov:trust:${input.idempotencyKey}`,
        correlationId: auth.requestId,
        payload: { subscriberId: sub.id, serviceId: svc?.id ?? null, invoiceId: invoice.id, trustActivation: true, podSent: false },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'trust.activated',
        resourceType: 'invoice',
        resourceId: invoice.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          partnerId: activating.id,
          subscriberId: sub.id,
          packageId: pkg.id,
          serviceId: svc?.id ?? null,
          retailMinor: retailMinor.toString(),
          activatingDebitMinor: calc.activatingDebitMinor.toString(),
        },
      });

      return {
        data: {
          idempotentReplay: false,
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          serviceId: svc?.id ?? null,
          warning,
          wholesaleJournalId: wsJournal.id,
          activatingDebitMinor: calc.activatingDebitMinor.toString(),
          netWholesaleRevenueMinor: calc.netWholesaleRevenueMinor.toString(),
          margins: calc.margins.map((m) => ({ partnerId: m.partnerId, marginMinor: m.marginMinor.toString(), pendingUntil: pendingUntil.toISOString() })),
          podSent: false,
        },
      };
    });
  }

  // --- J5: Controlled Reversal <= 24h (WS-REV-001..004, C-17, WS-T9) ---

  async reverseActivation(auth: AuthContext, wholesaleJournalId: string, reason: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const orig = await tx.journalEntry.findFirst({
        where: { id: wholesaleJournalId, tenantId: auth.tenantId! },
        include: { lines: { include: { account: true } } },
      });
      if (!orig) throw Errors.notFound('JOURNAL_NOT_FOUND', 'Activation journal not found.');
      if (orig.sourceType !== 'TRUST_ACTIVATION_WHOLESALE') {
        throw Errors.conflict('NOT_ACTIVATION_JOURNAL', 'Only trust activation wholesale journals can be reversed here.');
      }
      if (orig.reversedById) {
        throw Errors.conflict('ALREADY_REVERSED', 'Activation has already been reversed.');
      }
      if (Date.now() - orig.createdAt.getTime() > TWENTY_FOUR_HOURS_MS) {
        throw Errors.conflict(
          'REVERSAL_WINDOW_EXPIRED',
          'Full reversal is only allowed within 24 hours of activation (C-17). Use correction documents + IOU.',
        );
      }

      // Lock all affected partner wallets in deterministic order
      const walletLines = await tx.walletJournalLine.findMany({
        where: { tenantId: auth.tenantId!, entryGroupId: orig.id },
      });
      const partnerIds = Array.from(
        new Set(orig.lines.map((l) => l.partnerId).filter((p): p is string => Boolean(p))),
      );
      const lockedWallets = await this.lockWalletsTx(tx, auth.tenantId!, partnerIds);

      const revJournal = await this.ledger.reverseJournalTx(tx, auth.tenantId!, orig.id, reason, auth.userId);
      const now = new Date();

      // Reverse wallet lines: refund debit to available; cancel pending margins cleanly OR issue IOU if released!
      const results = [];
      for (const wl of walletLines) {
        const wallet = Array.from(lockedWallets.values()).find((w) => w.id === wl.walletId);
        if (!wallet) continue;
        if (wl.lineType === 'WHOLESALE_DEBIT') {
          const refund = -wl.amountMinor;
          await tx.partnerWallet.update({
            where: { id: wallet.id },
            data: { availableBalanceMinor: { increment: refund }, version: { increment: 1 } },
          });
          results.push({ walletId: wallet.id, action: 'REFUNDED_AVAILABLE', amountMinor: refund.toString() });
        } else if (wl.lineType === 'MARGIN_CREDIT') {
          const insidePendingWindow = wl.pendingUntil && wl.pendingUntil > now && !wl.releasedAt;
          if (insidePendingWindow) {
            await tx.partnerWallet.update({
              where: { id: wallet.id },
              data: { pendingBalanceMinor: { decrement: wl.amountMinor }, version: { increment: 1 } },
            });
            results.push({ walletId: wallet.id, action: 'PENDING_CANCELLED', amountMinor: wl.amountMinor.toString() });
          } else {
            if (wallet.iou_cap_minor > 0n && wallet.iou_balance_minor + wl.amountMinor > wallet.iou_cap_minor) {
              throw Errors.conflict(
                'IOU_CAP_EXCEEDED',
                `Reversal would push wallet IOU balance (${wallet.iou_balance_minor + wl.amountMinor}) above cap (${wallet.iou_cap_minor}).`,
              );
            }
            const clearPending = !wl.releasedAt && wallet.pending_balance_minor >= wl.amountMinor ? wl.amountMinor : 0n;
            await tx.partnerWallet.update({
              where: { id: wallet.id },
              data: {
                iouBalanceMinor: { increment: wl.amountMinor },
                ...(clearPending > 0n ? { pendingBalanceMinor: { decrement: clearPending } } : {}),
                version: { increment: 1 },
              },
            });
            results.push({ walletId: wallet.id, action: 'IOU_CHARGED', amountMinor: wl.amountMinor.toString() });
          }
        }
        await tx.walletJournalLine.create({
          data: {
            tenantId: auth.tenantId!,
            walletId: wl.walletId,
            entryGroupId: revJournal.id,
            lineType: 'REVERSAL',
            amountMinor: -wl.amountMinor,
            currency: wl.currency,
            sourceEventKey: `wrev:${wl.id}:${randomUUID().slice(0, 6)}`,
            description: `Reversal: ${reason}`,
          },
        });
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'activation.reversed',
        resourceType: 'journal_entry',
        resourceId: orig.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { reversalJournalId: revJournal.id, reason, walletActions: results },
      });

      return { data: { reversalJournalId: revJournal.id, originalJournalId: orig.id, walletActions: results } };
    });
  }

  private serializePayment(p: {
    id: string;
    receiptNumber: string;
    idempotencyKey: string;
    subscriberId: string;
    partnerId: string | null;
    method: string;
    amountMinor: bigint;
    currency: string;
    payerName: string | null;
    collectorUserId: string | null;
    status: string;
    paymentDate: Date;
    postedJournalId: string | null;
    createdAt: Date;
    allocations?: Array<{ id: string; invoiceId: string; amountMinor: bigint; allocationStrategy: string }>;
    custody?: { id: string; status: string; amountMinor: bigint; handedOverMinor: bigint; discrepancyMinor: bigint } | null;
  }) {
    return {
      id: p.id,
      receiptNumber: p.receiptNumber,
      idempotencyKey: p.idempotencyKey,
      subscriberId: p.subscriberId,
      partnerId: p.partnerId,
      method: p.method,
      amountMinor: p.amountMinor.toString(),
      currency: p.currency,
      payerName: p.payerName,
      collectorUserId: p.collectorUserId,
      status: p.status,
      paymentDate: p.paymentDate.toISOString().slice(0, 10),
      postedJournalId: p.postedJournalId,
      createdAt: p.createdAt.toISOString(),
      allocations: (p.allocations ?? []).map((a) => ({
        id: a.id,
        invoiceId: a.invoiceId,
        amountMinor: a.amountMinor.toString(),
        allocationStrategy: a.allocationStrategy,
      })),
      custody: p.custody
        ? {
            id: p.custody.id,
            status: p.custody.status,
            amountMinor: p.custody.amountMinor.toString(),
            handedOverMinor: p.custody.handedOverMinor.toString(),
            discrepancyMinor: p.custody.discrepancyMinor.toString(),
          }
        : null,
    };
  }
}
