import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { Prisma } from '@isp/database';
import {
  buildPeriodKey,
  calculateTaxBreakdown,
  customDaysExpiry,
  latePaymentReanchor,
  nextRollingAnchorDate,
  normalizePhone,
  parseCalendarDate,
  toCalendarDate,
  type TaxConfig,
} from '@isp/domain';
import { enqueueEvent } from '@isp/queue';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';
import { LedgerService } from '../ledger/ledger.service';

export const taxComponentSchema = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(100),
  rateBps: z.number().int().min(0).max(10000),
  mode: z.enum(['EXCLUSIVE', 'INCLUSIVE']),
  priority: z.number().int().min(0).max(100),
  roundingMode: z.enum(['HALF_UP', 'HALF_EVEN', 'TRUNCATE']).default('HALF_UP'),
  appliesTo: z.array(z.enum(['RECURRING', 'ONE_TIME', 'FEE'])).min(1),
});

export const updateTaxConfigSchema = z.object({
  registrationNumber: z.string().trim().max(80).nullable().optional(),
  compound: z.boolean().default(false),
  components: z.array(taxComponentSchema).max(20).default([]),
});

export const taxPreviewSchema = z.object({
  amountMinor: z.coerce.bigint().min(0n),
  applicability: z.enum(['RECURRING', 'ONE_TIME', 'FEE']).default('RECURRING'),
  exempt: z.boolean().default(false),
});

export const createSubscriptionSchema = z.object({
  subscriberId: z.string().uuid(),
  serviceId: z.string().uuid(),
  partnerId: z.string().uuid().nullable().optional(),
  startDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  billingCycleType: z.enum(['CALENDAR_MONTH', 'FIXED_DAYS', 'FIXED_DATE_EXPIRY']).default('CALENDAR_MONTH'),
  cycleDays: z.number().int().min(1).max(365).optional(),
  monthlyPriceMinor: z.coerce.bigint().min(0n).optional(),
  graceDays: z.number().int().min(0).max(90).default(3),
  autoRenew: z.boolean().optional(),
  autoPay: z.boolean().optional(),
});

export const createInvoiceSchema = z.object({
  subscriberId: z.string().uuid(),
  subscriptionId: z.string().uuid().nullable().optional(),
  partnerId: z.string().uuid().nullable().optional(),
  periodKey: z.string().trim().max(80).nullable().optional(),
  arising: z.enum(['PAID_RENEWAL', 'TRUST_ACTIVATION', 'MANUAL', 'ADJUSTMENT', 'RECOVERY']).default('MANUAL'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(500).nullable().optional(),
  issueImmediately: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(2).max(200),
        quantity: z.number().int().min(1).max(1000).default(1),
        unitPriceMinor: z.coerce.bigint().min(0n),
        applicability: z.enum(['RECURRING', 'ONE_TIME', 'FEE']).default('RECURRING'),
      }),
    )
    .min(1),
});

export const runBillingSchema = z.object({
  runDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  runKey: z.string().trim().min(3).max(120).optional(),
});

export const writeOffSchema = z.object({
  reason: z.string().trim().min(5).max(400),
});

@Injectable()
export class BillingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ledger: LedgerService,
  ) {}

  // --- I5: Tax Config & Preview ---

  async getTaxConfigTx(tx: Prisma.TransactionClient, tenantId: string): Promise<TaxConfig & { registrationNumber: string | null }> {
    const row = await tx.taxConfig.findUnique({ where: { tenantId } });
    if (!row) return { registrationNumber: null, compound: false, components: [] };
    return {
      registrationNumber: row.registrationNumber,
      compound: row.compound,
      components: (row.components as unknown as TaxConfig['components']) ?? [],
    };
  }

  async getTaxConfig(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => ({
      data: await this.getTaxConfigTx(tx, auth.tenantId!),
    }));
  }

  async updateTaxConfig(auth: AuthContext, input: z.infer<typeof updateTaxConfigSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const saved = await tx.taxConfig.upsert({
        where: { tenantId: auth.tenantId! },
        create: {
          tenantId: auth.tenantId!,
          registrationNumber: input.registrationNumber ?? null,
          compound: input.compound,
          components: input.components as unknown as Prisma.InputJsonValue,
        },
        update: {
          registrationNumber: input.registrationNumber ?? null,
          compound: input.compound,
          components: input.components as unknown as Prisma.InputJsonValue,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'tax_config.updated',
        resourceType: 'tax_config',
        resourceId: saved.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { compound: saved.compound, componentCount: input.components.length },
      });
      return { data: saved };
    });
  }

  async previewTax(auth: AuthContext, input: z.infer<typeof taxPreviewSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const config = await this.getTaxConfigTx(tx, auth.tenantId!);
      const res = calculateTaxBreakdown({
        amountMinor: input.amountMinor,
        config,
        applicability: input.applicability,
        exempt: input.exempt,
      });
      return {
        data: {
          taxMode: res.taxMode,
          netMinor: res.netMinor.toString(),
          taxMinor: res.taxMinor.toString(),
          totalMinor: res.totalMinor.toString(),
          lines: res.lines.map((l) => ({
            ...l,
            taxableBaseMinor: l.taxableBaseMinor.toString(),
            taxMinor: l.taxMinor.toString(),
          })),
        },
      };
    });
  }

  // --- I1: Subscriptions & Rolling Anchors ---

  async listSubscriptions(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.subscription.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return {
        data: rows.map((s) => ({
          ...s,
          monthlyPriceMinor: s.monthlyPriceMinor.toString(),
          nextBillingDate: s.nextBillingDate.toISOString().slice(0, 10),
        })),
      };
    });
  }

  async createSubscription(auth: AuthContext, input: z.infer<typeof createSubscriptionSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const svc = await tx.subscriberService.findFirst({
        where: {
          id: input.serviceId,
          subscriberId: input.subscriberId,
          tenantId: auth.tenantId!,
          subscriber: { ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        },
      });
      if (!svc) throw Errors.notFound('SERVICE_NOT_FOUND', 'Service not found for subscriber.');
      if (input.partnerId) {
        const partner = await tx.partner.findFirst({
          where: { id: input.partnerId, tenantId: auth.tenantId! },
          select: { id: true },
        });
        if (!partner) throw Errors.badRequest('PARTNER_NOT_FOUND', 'Partner does not exist in this workspace.');
      }

      const startCal = parseCalendarDate(input.startDateIso);
      const periodStart = new Date(Date.UTC(startCal.year, startCal.month - 1, startCal.day));
      let periodEnd: Date;
      let anchorDay: number | null = null;
      if (input.billingCycleType === 'CALENDAR_MONTH') {
        anchorDay = startCal.day;
        const nextCal = nextRollingAnchorDate(startCal, anchorDay, 1);
        periodEnd = new Date(Date.UTC(nextCal.year, nextCal.month - 1, nextCal.day));
      } else {
        periodEnd = customDaysExpiry(periodStart, input.cycleDays ?? 30);
      }

      const snap = (svc.packageSnapshot ?? {}) as Record<string, unknown>;
      const resolvedAutoRenew =
        input.autoRenew !== undefined ? input.autoRenew : Boolean(snap.autoRenewDefault ?? false);
      const resolvedAutoPay =
        input.autoPay !== undefined ? input.autoPay : Boolean(snap.autoPaymentDefault ?? false);

      const sub = await tx.subscription.create({
        data: {
          tenantId: auth.tenantId!,
          subscriberId: input.subscriberId,
          serviceId: svc.id,
          packageId: svc.packageId,
          packageVersionId: svc.packageVersionId,
          partnerId: input.partnerId ?? null,
          priceSnapshot: svc.packageSnapshot as Prisma.InputJsonValue,
          monthlyPriceMinor: input.monthlyPriceMinor ?? svc.agreedMonthlyMinor,
          currency: svc.currency,
          billingCycleType: input.billingCycleType,
          anchorDay,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          nextBillingDate: periodEnd,
          autoRenew: resolvedAutoRenew,
          autoPay: resolvedAutoPay,
          graceDays: input.graceDays,
          status: 'ACTIVE',
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'subscription.created',
        resourceType: 'subscription',
        resourceId: sub.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { subscriberId: sub.subscriberId, serviceId: sub.serviceId, billingCycleType: sub.billingCycleType },
      });
      return {
        data: {
          ...sub,
          monthlyPriceMinor: sub.monthlyPriceMinor.toString(),
          nextBillingDate: sub.nextBillingDate.toISOString().slice(0, 10),
        },
      };
    });
  }

  async reanchorSubscription(auth: AuthContext, id: string, paymentDateIso: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscription.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!sub) throw Errors.notFound('SUBSCRIPTION_NOT_FOUND', 'Subscription not found.');
      const res = latePaymentReanchor(parseCalendarDate(paymentDateIso));
      const periodStart = new Date(Date.UTC(res.periodStart.year, res.periodStart.month - 1, res.periodStart.day));
      const periodEnd = new Date(Date.UTC(res.periodEnd.year, res.periodEnd.month - 1, res.periodEnd.day));
      const updated = await tx.subscription.update({
        where: { id: sub.id },
        data: {
          anchorDay: res.anchorDay,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          nextBillingDate: periodEnd,
          status: 'ACTIVE',
        },
      });
      return {
        data: {
          ...updated,
          monthlyPriceMinor: updated.monthlyPriceMinor.toString(),
          nextBillingDate: updated.nextBillingDate.toISOString().slice(0, 10),
        },
      };
    });
  }

  // --- I2: Pro-forma Renewal Notices (ZERO ledger / ZERO tax) & Void Sweep ---

  async generateNotices(auth: AuthContext, targetDateIso: string, leadDays = 7) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const base = new Date(`${targetDateIso}T00:00:00.000Z`);
      const windowEnd = new Date(base.getTime() + leadDays * 86_400_000);
      const dueSubs = await tx.subscription.findMany({
        where: {
          tenantId: auth.tenantId!,
          status: { in: ['ACTIVE', 'GRACE'] },
          nextBillingDate: { lte: windowEnd },
        },
      });

      let created = 0;
      let skipped = 0;
      for (const s of dueSubs) {
        const startCal = toCalendarDate(s.currentPeriodEnd, 'UTC');
        const periodStart = new Date(Date.UTC(startCal.year, startCal.month - 1, startCal.day));
        const nextCal =
          s.billingCycleType === 'CALENDAR_MONTH'
            ? nextRollingAnchorDate(startCal, s.anchorDay ?? startCal.day, 1)
            : toCalendarDate(customDaysExpiry(periodStart, 30), 'UTC');
        const periodEnd = new Date(Date.UTC(nextCal.year, nextCal.month - 1, nextCal.day));
        const targetPeriodKey = buildPeriodKey(periodStart, periodEnd);

        const existing = await tx.renewalNotice.findUnique({
          where: {
            tenantId_subscriptionId_targetPeriodKey: {
              tenantId: auth.tenantId!,
              subscriptionId: s.id,
              targetPeriodKey,
            },
          },
        });
        if (existing) {
          skipped++;
          continue;
        }
        await tx.renewalNotice.create({
          data: {
            tenantId: auth.tenantId!,
            subscriptionId: s.id,
            subscriberId: s.subscriberId,
            targetPeriodKey,
            periodStart,
            periodEnd,
            dueDate: periodStart,
            suggestedAmountMinor: s.monthlyPriceMinor,
            currency: s.currency,
            status: 'NOTIFIED',
          },
        });
        created++;
      }
      return { data: { created, skipped, checkedSubscriptions: dueSubs.length, ledgerRowsCreated: 0 } };
    });
  }

  async listNotices(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.renewalNotice.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return {
        data: rows.map((n) => ({
          ...n,
          suggestedAmountMinor: n.suggestedAmountMinor.toString(),
          dueDate: n.dueDate.toISOString().slice(0, 10),
        })),
      };
    });
  }

  async voidSweepNotices(auth: AuthContext, asOfDateIso: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const cutoff = new Date(`${asOfDateIso}T00:00:00.000Z`);
      const candidates = await tx.renewalNotice.findMany({
        where: {
          tenantId: auth.tenantId!,
          status: { in: ['PLANNED', 'NOTIFIED'] },
          dueDate: { lt: cutoff },
        },
      });
      for (const n of candidates) {
        await tx.renewalNotice.update({
          where: { id: n.id },
          data: { status: 'VOIDED', voidedAt: new Date(), voidReason: `Month-end sweep as of ${asOfDateIso}` },
        });
      }
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'renewal_notice.void_sweep',
        resourceType: 'renewal_notice',
        resourceId: auth.tenantId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { asOfDateIso, voidedCount: candidates.length, issuedInvoicesTouched: 0 },
      });
      return { data: { voidedCount: candidates.length, issuedInvoicesTouched: 0 } };
    });
  }

  // --- I3: Idempotent Billing Runs ---

  async executeBillingRun(auth: AuthContext, input: z.infer<typeof runBillingSchema>) {
    const runDate = new Date(`${input.runDate}T00:00:00.000Z`);
    const runKey = input.runKey ?? `run:${input.runDate}`;

    // Initialize run record and fetch due subscriptions with a short lock-checked transaction.
    const { runId, dueSubs } = await this.db.withTenant(auth.tenantId!, async (tx) => {
      const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtext(${`billing-run:${auth.tenantId!}:${runKey}`})) AS locked
      `;
      if (lockRows[0]?.locked !== true) {
        throw Errors.conflict('BILLING_RUN_IN_PROGRESS', `Billing run "${runKey}" is already executing.`);
      }
      let run = await tx.billingRun.findUnique({
        where: { tenantId_runKey: { tenantId: auth.tenantId!, runKey } },
      });
      if (!run) {
        run = await tx.billingRun.create({
          data: { tenantId: auth.tenantId!, runKey, runDate, status: 'RUNNING' },
        });
      }
      const subs = await tx.subscription.findMany({
        where: {
          tenantId: auth.tenantId!,
          autoRenew: true,
          status: 'ACTIVE',
          nextBillingDate: { lte: runDate },
        },
      });
      return { runId: run.id, dueSubs: subs };
    });

    let succeeded = 0;
    let skipped = 0;
    let failed = 0;

    // Process each subscription in its OWN transaction so one DB error never aborts remaining items (25P02).
    for (const sub of dueSubs) {
      const startCal = toCalendarDate(sub.currentPeriodEnd, 'UTC');
      const periodStart = new Date(Date.UTC(startCal.year, startCal.month - 1, startCal.day));
      const periodEnd =
        sub.billingCycleType === 'CALENDAR_MONTH'
          ? (() => {
              const nextCal = nextRollingAnchorDate(startCal, sub.anchorDay ?? startCal.day, 1);
              return new Date(Date.UTC(nextCal.year, nextCal.month - 1, nextCal.day));
            })()
          : customDaysExpiry(periodStart, 30);
      const periodKey = buildPeriodKey(periodStart, periodEnd);

      try {
        const outcome = await this.db.withTenant(auth.tenantId!, async (tx) => {
          const existingInv = await tx.invoice.findFirst({
            where: { tenantId: auth.tenantId!, subscriptionId: sub.id, periodKey },
          });
          if (existingInv) {
            await tx.billingRunItem.upsert({
              where: {
                billingRunId_subscriptionId_periodKey: {
                  billingRunId: runId,
                  subscriptionId: sub.id,
                  periodKey,
                },
              },
              create: {
                tenantId: auth.tenantId!,
                billingRunId: runId,
                subscriptionId: sub.id,
                periodKey,
                status: 'SKIPPED_DUPLICATE',
                invoiceId: existingInv.id,
              },
              update: {},
            });
            return 'skipped' as const;
          }

          const inv = await this.createAndOptionallyIssueInvoiceTx(tx, auth, {
            subscriberId: sub.subscriberId,
            subscriptionId: sub.id,
            partnerId: sub.partnerId,
            periodKey,
            arising: 'PAID_RENEWAL',
            dueDate: input.runDate,
            notes: `Auto-billing run ${runKey}`,
            issueImmediately: true,
            lines: [
              {
                description: `Subscription renewal (${periodKey})`,
                quantity: 1,
                unitPriceMinor: sub.monthlyPriceMinor,
                applicability: 'RECURRING',
              },
            ],
          });
          await tx.subscription.update({
            where: { id: sub.id },
            data: { currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, nextBillingDate: periodEnd },
          });
          await tx.billingRunItem.upsert({
            where: {
              billingRunId_subscriptionId_periodKey: {
                billingRunId: runId,
                subscriptionId: sub.id,
                periodKey,
              },
            },
            create: {
              tenantId: auth.tenantId!,
              billingRunId: runId,
              subscriptionId: sub.id,
              periodKey,
              status: 'ISSUED',
              invoiceId: inv.id,
            },
            update: { status: 'ISSUED', invoiceId: inv.id },
          });
          return 'succeeded' as const;
        });
        if (outcome === 'skipped') skipped++;
        else succeeded++;
      } catch (err) {
        failed++;
        await this.db.withTenant(auth.tenantId!, (tx) =>
          tx.billingRunItem.upsert({
            where: {
              billingRunId_subscriptionId_periodKey: {
                billingRunId: runId,
                subscriptionId: sub.id,
                periodKey,
              },
            },
            create: {
              tenantId: auth.tenantId!,
              billingRunId: runId,
              subscriptionId: sub.id,
              periodKey,
              status: 'FAILED',
              errorMessage: err instanceof Error ? err.message : 'Billing error',
            },
            update: { status: 'FAILED', errorMessage: err instanceof Error ? err.message : 'Billing error' },
          }),
        );
      }
    }

    const finalStatus = failed === 0 ? 'COMPLETED' : succeeded === 0 ? 'FAILED' : 'PARTIAL';
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const updated = await tx.billingRun.update({
        where: { id: runId },
        data: {
          status: finalStatus,
          totalItems: dueSubs.length,
          succeededItems: succeeded,
          skippedItems: skipped,
          failedItems: failed,
          completedAt: new Date(),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'billing_run.completed',
        resourceType: 'billing_run',
        resourceId: runId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { runKey, status: finalStatus, total: dueSubs.length, succeeded, skipped, failed },
      });
      return { data: updated };
    });
  }

  // --- I4: Invoice Lifecycle, Credit Notes, Write-Off ---

  async createAndOptionallyIssueInvoiceTx(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    input: z.infer<typeof createInvoiceSchema>,
  ) {
    const sub = await tx.subscriber.findFirst({ where: { id: input.subscriberId, tenantId: auth.tenantId! } });
    if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
    const effectivePartnerId = input.partnerId ?? sub.partnerRef ?? null;
    let taxConfig = await this.getTaxConfigTx(tx, auth.tenantId!);
    let taxExempt = sub.taxExempt;
    if (effectivePartnerId) {
      const modeRow = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: 'platform.partner_tax_mode' } },
        select: { value: true },
      });
      if (modeRow?.value === 'PARTNER_OVERRIDE') {
        const overrideRow = await tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: `partner.${effectivePartnerId}.tax_config` } },
          select: { value: true },
        });
        if (overrideRow?.value && typeof overrideRow.value === 'object') {
          const ov = overrideRow.value as {
            registrationNumber?: string | null;
            taxExempt?: boolean;
            compound?: boolean;
            components?: TaxConfig['components'];
          };
          taxConfig = {
            registrationNumber: ov.registrationNumber ?? null,
            compound: Boolean(ov.compound),
            components: ov.components ?? [],
          };
          if (ov.taxExempt) taxExempt = true;
        }
      }
    }

    let netSum = 0n;
    let taxSum = 0n;
    let totalSum = 0n;
    const taxModeSet = new Set<string>();
    const lineCreates: Prisma.InvoiceLineCreateWithoutInvoiceInput[] = [];
    const aggregateSnapshot: unknown[] = [];

    for (const line of input.lines) {
      const gross = line.unitPriceMinor * BigInt(line.quantity);
      const calc = calculateTaxBreakdown({
        amountMinor: gross,
        config: taxConfig,
        applicability: line.applicability,
        exempt: taxExempt,
      });
      taxModeSet.add(calc.taxMode);
      netSum += calc.netMinor;
      taxSum += calc.taxMinor;
      totalSum += calc.totalMinor;
      const snap = calc.lines.map((tl) => ({
        componentId: tl.componentId,
        name: tl.name,
        rateBps: tl.rateBps,
        mode: tl.mode,
        taxableBaseMinor: tl.taxableBaseMinor.toString(),
        taxMinor: tl.taxMinor.toString(),
      }));
      aggregateSnapshot.push(...snap);
      lineCreates.push({
        tenant: { connect: { id: auth.tenantId! } },
        description: line.description,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        netMinor: calc.netMinor,
        taxMinor: calc.taxMinor,
        totalMinor: calc.totalMinor,
        taxSnapshot: snap as Prisma.InputJsonValue,
      });
    }

    const dueDate = new Date(`${input.dueDate}T00:00:00.000Z`);
    const invoiceNumber = await this.ledger.nextSequenceTx(tx, auth.tenantId!, 'INV', dueDate.getUTCFullYear());
    const taxMode = taxModeSet.size === 1 ? Array.from(taxModeSet)[0] : 'MIXED';

    const subscription = input.subscriptionId
      ? await tx.subscription.findFirst({
          where: { id: input.subscriptionId, tenantId: auth.tenantId! },
          select: { currency: true, graceDays: true },
        })
      : null;
    const currencySetting = subscription
      ? null
      : await tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: 'tenant.currency' } },
          select: { value: true },
        });
    const invoiceCurrency =
      subscription?.currency ??
      (typeof currencySetting?.value === 'string' && currencySetting.value.length === 3
        ? currencySetting.value
        : 'USD');
    const graceDays = subscription?.graceDays ?? (sub.creditTermsDays > 0 ? sub.creditTermsDays : 3);

    const inv = await tx.invoice.create({
      data: {
        tenantId: auth.tenantId!,
        invoiceNumber,
        docType: 'INVOICE',
        arising: input.arising,
        status: 'DRAFT',
        subscriberId: sub.id,
        subscriptionId: input.subscriptionId ?? null,
        partnerId: input.partnerId ?? sub.partnerRef ?? null,
        periodKey: input.periodKey ?? null,
        netAmountMinor: netSum,
        taxAmountMinor: taxSum,
        totalAmountMinor: totalSum,
        currency: invoiceCurrency,
        taxMode,
        taxRateSnapshot: aggregateSnapshot as Prisma.InputJsonValue,
        dueDate,
        graceEndsAt: new Date(dueDate.getTime() + graceDays * 86_400_000),
        notes: input.notes ?? null,
        lines: { create: lineCreates },
      },
      include: { lines: true, allocations: true },
    });

    if (input.issueImmediately) {
      return this.issueInvoiceTx(tx, auth, inv.id);
    }
    return inv;
  }

  async issueInvoiceTx(tx: Prisma.TransactionClient, auth: AuthContext, invoiceId: string) {
    const inv = await tx.invoice.findFirst({
      where: { id: invoiceId, tenantId: auth.tenantId! },
      include: { lines: true, allocations: true },
    });
    if (!inv) throw Errors.notFound('INVOICE_NOT_FOUND', 'Invoice not found.');
    if (inv.status !== 'DRAFT') {
      throw Errors.conflict('ALREADY_ISSUED', 'Only DRAFT invoices can be issued.');
    }

    const journalLines = [
      {
        accountCode: '1100',
        debitMinor: inv.totalAmountMinor,
        creditMinor: 0n,
        subscriberId: inv.subscriberId,
        partnerId: inv.partnerId,
        invoiceId: inv.id,
        memo: `Invoice ${inv.invoiceNumber} issued`,
      },
      {
        accountCode: '4100',
        debitMinor: 0n,
        creditMinor: inv.netAmountMinor,
        subscriberId: inv.subscriberId,
        partnerId: inv.partnerId,
        invoiceId: inv.id,
        memo: `Service revenue ${inv.invoiceNumber}`,
      },
    ];
    if (inv.taxAmountMinor > 0n) {
      journalLines.push({
        accountCode: '2200',
        debitMinor: 0n,
        creditMinor: inv.taxAmountMinor,
        subscriberId: inv.subscriberId,
        partnerId: inv.partnerId,
        invoiceId: inv.id,
        memo: `Tax payable ${inv.invoiceNumber}`,
      });
    }

    const { entry } = await this.ledger.postJournalTx(tx, {
      tenantId: auth.tenantId!,
      branchId: auth.branchId ?? null,
      postingDate: new Date(),
      sourceType: 'INVOICE_ISSUE',
      sourceId: inv.id,
      postingKey: `inv-issue:${inv.id}`,
      currency: inv.currency,
      description: `Issue invoice ${inv.invoiceNumber}`,
      lines: journalLines,
      actorUserId: auth.userId,
    });

    return tx.invoice.update({
      where: { id: inv.id },
      data: { status: 'ISSUED', issuedAt: new Date(), postedJournalId: entry.id },
      include: { lines: true, allocations: true },
    });
  }

  async listInvoices(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      let branchSubIds: string[] | null = null;
      if (auth.branchId) {
        const subs = await tx.subscriber.findMany({
          where: { tenantId: auth.tenantId!, branchId: auth.branchId },
          select: { id: true },
        });
        branchSubIds = subs.map((s) => s.id);
      }
      const rows = await tx.invoice.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(branchSubIds !== null ? { subscriberId: { in: branchSubIds } } : {}),
        },
        include: { allocations: { select: { amountMinor: true } }, lines: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return { data: rows.map((inv) => this.serializeInvoice(inv)) };
    });
  }

  async getInvoice(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const inv = await tx.invoice.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: { lines: true, allocations: true },
      });
      if (!inv) throw Errors.notFound('INVOICE_NOT_FOUND', 'Invoice not found.');
      return { data: this.serializeInvoice(inv) };
    });
  }

  async createInvoice(auth: AuthContext, input: z.infer<typeof createInvoiceSchema>) {
    try {
      const inv = await this.db.withTenant(auth.tenantId!, (tx) =>
        this.createAndOptionallyIssueInvoiceTx(tx, auth, input),
      );
      return { data: this.serializeInvoice(inv) };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw Errors.conflict('DUPLICATE_INVOICE_PERIOD', 'An invoice already exists for this subscription and period.');
      }
      throw err;
    }
  }

  async issueInvoice(auth: AuthContext, id: string) {
    const inv = await this.db.withTenant(auth.tenantId!, (tx) => this.issueInvoiceTx(tx, auth, id));
    return { data: this.serializeInvoice(inv) };
  }

  async voidInvoice(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!inv) throw Errors.notFound('INVOICE_NOT_FOUND', 'Invoice not found.');
      if (inv.status !== 'DRAFT') {
        throw Errors.conflict(
          'CANNOT_VOID_ISSUED_INVOICE',
          'Issued invoices cannot be voided directly. Issue a credit note instead (WS-DOC-003).',
        );
      }
      const updated = await tx.invoice.update({
        where: { id: inv.id },
        data: { status: 'VOID' },
        include: { lines: true, allocations: true },
      });
      return { data: this.serializeInvoice(updated) };
    });
  }

  async createCreditNote(auth: AuthContext, invoiceId: string, reason: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const orig = await tx.invoice.findFirst({
        where: { id: invoiceId, tenantId: auth.tenantId! },
        include: { lines: true },
      });
      if (!orig) throw Errors.notFound('INVOICE_NOT_FOUND', 'Invoice not found.');
      if (!['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(orig.status)) {
        throw Errors.conflict('INVALID_STATE', 'Only issued or paid invoices can be credited.');
      }

      const cnNumber = await this.ledger.nextSequenceTx(tx, auth.tenantId!, 'CN', new Date().getUTCFullYear());
      const journalLines = [
        {
          accountCode: '4100',
          debitMinor: orig.netAmountMinor,
          creditMinor: 0n,
          subscriberId: orig.subscriberId,
          invoiceId: orig.id,
          memo: `Credit note ${cnNumber} net reversal`,
        },
        {
          accountCode: '1100',
          debitMinor: 0n,
          creditMinor: orig.totalAmountMinor,
          subscriberId: orig.subscriberId,
          invoiceId: orig.id,
          memo: `Credit note ${cnNumber} AR reduction`,
        },
      ];
      if (orig.taxAmountMinor > 0n) {
        journalLines.push({
          accountCode: '2200',
          debitMinor: orig.taxAmountMinor,
          creditMinor: 0n,
          subscriberId: orig.subscriberId,
          invoiceId: orig.id,
          memo: `Credit note ${cnNumber} tax reversal`,
        });
      }

      const { entry } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'CREDIT_NOTE',
        sourceId: orig.id,
        postingKey: `cn:${orig.id}`,
        currency: orig.currency,
        description: `Credit note ${cnNumber} for ${orig.invoiceNumber}: ${reason}`,
        lines: journalLines,
        actorUserId: auth.userId,
      });

      const cn = await tx.invoice.create({
        data: {
          tenantId: auth.tenantId!,
          invoiceNumber: cnNumber,
          docType: 'CREDIT_NOTE',
          arising: 'ADJUSTMENT',
          status: 'ISSUED',
          subscriberId: orig.subscriberId,
          partnerId: orig.partnerId,
          netAmountMinor: orig.netAmountMinor,
          taxAmountMinor: orig.taxAmountMinor,
          totalAmountMinor: orig.totalAmountMinor,
          currency: orig.currency,
          taxMode: orig.taxMode,
          taxRateSnapshot: orig.taxRateSnapshot as Prisma.InputJsonValue,
          dueDate: new Date(),
          issuedAt: new Date(),
          postedJournalId: entry.id,
          creditForInvoiceId: orig.id,
          notes: reason,
          lines: {
            create: orig.lines.map((l) => ({
              tenant: { connect: { id: auth.tenantId! } },
              description: `Credit: ${l.description}`,
              quantity: l.quantity,
              unitPriceMinor: l.unitPriceMinor,
              netMinor: l.netMinor,
              taxMinor: l.taxMinor,
              totalMinor: l.totalMinor,
              taxSnapshot: l.taxSnapshot as Prisma.InputJsonValue,
            })),
          },
        },
        include: { lines: true, allocations: true },
      });
      await tx.invoice.update({ where: { id: orig.id }, data: { status: 'CREDITED' } });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'invoice.credit_note_created',
        resourceType: 'invoice',
        resourceId: cn.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { originalInvoiceId: orig.id, reason, totalAmountMinor: cn.totalAmountMinor.toString() },
      });
      return { data: this.serializeInvoice(cn) };
    });
  }

  // --- J6: Arrears Write-Off & Bad-Debt Recovery (WS-ARR-001..006 / C-23) ---

  async writeOffInvoice(auth: AuthContext, invoiceId: string, reason: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const inv = await tx.invoice.findFirst({
        where: { id: invoiceId, tenantId: auth.tenantId! },
        include: { allocations: true, lines: true },
      });
      if (!inv) throw Errors.notFound('INVOICE_NOT_FOUND', 'Invoice not found.');
      if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) {
        throw Errors.conflict('CANNOT_WRITE_OFF', 'Only open or partially paid invoices can be written off.');
      }
      const paid = inv.allocations.reduce((s, a) => s + a.amountMinor, 0n);
      const outstanding = inv.totalAmountMinor - paid;
      if (outstanding <= 0n) throw Errors.conflict('NO_OUTSTANDING', 'Invoice has zero outstanding balance.');

      const { entry } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'WRITE_OFF',
        sourceId: inv.id,
        postingKey: `writeoff:${inv.id}`,
        currency: inv.currency,
        description: `Bad-debt write-off for ${inv.invoiceNumber}: ${reason}`,
        lines: [
          {
            accountCode: '5200',
            debitMinor: outstanding,
            creditMinor: 0n,
            subscriberId: inv.subscriberId,
            partnerId: inv.partnerId,
            invoiceId: inv.id,
            memo: 'Bad-debt expense',
          },
          {
            accountCode: '1100',
            debitMinor: 0n,
            creditMinor: outstanding,
            subscriberId: inv.subscriberId,
            partnerId: inv.partnerId,
            invoiceId: inv.id,
            memo: 'AR written off',
          },
        ],
        actorUserId: auth.userId,
      });

      const updated = await tx.invoice.update({
        where: { id: inv.id },
        data: {
          status: 'WRITTEN_OFF',
          writtenOffAt: new Date(),
          writeOffReason: reason,
          writtenOffByUserId: auth.userId,
          postedJournalId: inv.postedJournalId ?? entry.id,
        },
        include: { lines: true, allocations: true },
      });
      return { data: this.serializeInvoice(updated) };
    });
  }

  async recoverWrittenOffInvoice(auth: AuthContext, invoiceId: string, amountMinor: bigint) {
    if (amountMinor <= 0n) throw Errors.validation('Recovery amount must be positive.');
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId: auth.tenantId! } });
      if (!inv) throw Errors.notFound('INVOICE_NOT_FOUND', 'Invoice not found.');
      if (inv.status !== 'WRITTEN_OFF') {
        throw Errors.conflict('NOT_WRITTEN_OFF', 'Recovery applies only to WRITTEN_OFF invoices.');
      }
      const prevJournals = await tx.journalEntry.findMany({
        where: { tenantId: auth.tenantId!, sourceType: 'BAD_DEBT_RECOVERY', sourceId: inv.id },
        select: { id: true },
      });
      const prevRecoveries =
        prevJournals.length > 0
          ? await tx.payment.aggregate({
              where: {
                tenantId: auth.tenantId!,
                method: 'RECOVERY',
                postedJournalId: { in: prevJournals.map((j) => j.id) },
              },
              _sum: { amountMinor: true },
            })
          : { _sum: { amountMinor: 0n } };
      const recoveredSoFar = prevRecoveries._sum.amountMinor ?? 0n;
      const remainingRecoverable = inv.totalAmountMinor - recoveredSoFar;
      if (amountMinor > remainingRecoverable) {
        throw Errors.conflict(
          'RECOVERY_EXCEEDS_BALANCE',
          `Recovery amount (${amountMinor}) exceeds remaining written-off balance (${remainingRecoverable}).`,
        );
      }

      const rcpNumber = await this.ledger.nextSequenceTx(tx, auth.tenantId!, 'RCP', new Date().getUTCFullYear());
      const { entry } = await this.ledger.postJournalTx(tx, {
        tenantId: auth.tenantId!,
        branchId: auth.branchId ?? null,
        postingDate: new Date(),
        sourceType: 'BAD_DEBT_RECOVERY',
        sourceId: inv.id,
        postingKey: `recovery:${inv.id}:${rcpNumber}`,
        currency: inv.currency,
        description: `Bad-debt recovery against ${inv.invoiceNumber}`,
        lines: [
          { accountCode: '1000', debitMinor: amountMinor, creditMinor: 0n, subscriberId: inv.subscriberId, invoiceId: inv.id, memo: 'Cash recovery' },
          { accountCode: '4200', debitMinor: 0n, creditMinor: amountMinor, subscriberId: inv.subscriberId, invoiceId: inv.id, memo: 'Bad-debt recovery income' },
        ],
        actorUserId: auth.userId,
      });

      const payment = await tx.payment.create({
        data: {
          tenantId: auth.tenantId!,
          receiptNumber: rcpNumber,
          idempotencyKey: `rec-pay:${inv.id}:${rcpNumber}`,
          subscriberId: inv.subscriberId,
          partnerId: inv.partnerId,
          method: 'RECOVERY',
          amountMinor,
          currency: inv.currency,
          collectorUserId: auth.userId,
          paymentDate: new Date(),
          postedJournalId: entry.id,
        },
      });
      return {
        data: {
          paymentId: payment.id,
          receiptNumber: payment.receiptNumber,
          journalId: entry.id,
          amountMinor: amountMinor.toString(),
        },
      };
    });
  }

  /** WS-T15: Neutral re-registration indicator — never exposes cross-partner details. */
  async checkUncollectedHistory(auth: AuthContext, phone: string, identityNumber = '') {
    const phoneNorm = normalizePhone(phone);
    const idNorm = identityNumber.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!phoneNorm && !idNorm) return { data: { hasUncollectedHistory: false } };
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const orClauses: Prisma.SubscriberWhereInput[] = [];
      if (phoneNorm) orClauses.push({ phoneNormalized: phoneNorm });
      if (idNorm) orClauses.push({ identityNormalized: idNorm });
      const subs = await tx.subscriber.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
          OR: orClauses,
        },
        select: { id: true },
      });
      if (subs.length === 0) return { data: { hasUncollectedHistory: false } };
      const count = await tx.invoice.count({
        where: {
          tenantId: auth.tenantId!,
          subscriberId: { in: subs.map((s) => s.id) },
          status: 'WRITTEN_OFF',
        },
      });
      return { data: { hasUncollectedHistory: count > 0 } };
    });
  }

  // --- I6: Dunning evaluator (notifications ONLY, never suspends directly) ---

  async evaluateDunning(auth: AuthContext, asOfDateIso: string) {
    const asOf = new Date(`${asOfDateIso}T00:00:00.000Z`);
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const openInvoices = await tx.invoice.findMany({
        where: {
          tenantId: auth.tenantId!,
          docType: 'INVOICE',
          status: { in: ['ISSUED', 'PARTIALLY_PAID', 'WRITTEN_OFF'] },
        },
        include: { allocations: { select: { amountMinor: true } } },
      });
      let fired = 0;
      for (const inv of openInvoices) {
        const allocated = inv.allocations.reduce((s, a) => s + a.amountMinor, 0n);
        if (inv.status !== 'WRITTEN_OFF' && allocated >= inv.totalAmountMinor) continue;
        const overdueDays = Math.floor((asOf.getTime() - inv.dueDate.getTime()) / 86_400_000);
        const graceDate = inv.graceEndsAt ?? new Date(inv.dueDate.getTime() + 3 * 86_400_000);
        const pastGrace = asOf.getTime() >= graceDate.getTime();
        let stepKey: string | null = null;
        if (overdueDays >= 90) stepKey = 'AGING_90';
        else if (overdueDays >= 60) stepKey = 'AGING_60';
        else if (overdueDays >= 30) stepKey = 'AGING_30';
        else if (inv.status !== 'WRITTEN_OFF' && pastGrace) stepKey = 'GRACE_END';
        else if (inv.status !== 'WRITTEN_OFF' && overdueDays >= 0) stepKey = 'ON_DUE';

        if (!stepKey) continue;
        const exists = await tx.dunningEvent.findUnique({
          where: { tenantId_invoiceId_stepKey: { tenantId: auth.tenantId!, invoiceId: inv.id, stepKey } },
        });
        if (exists) continue;
        await tx.dunningEvent.create({
          data: { tenantId: auth.tenantId!, invoiceId: inv.id, stepKey, channel: 'OUTBOX' },
        });
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'invoice',
          aggregateId: inv.id,
          type: `billing.dunning.${stepKey.toLowerCase()}`,
          dedupeKey: `dunning:${inv.id}:${stepKey}`,
          correlationId: auth.requestId,
          payload: { invoiceId: inv.id, subscriberId: inv.subscriberId, stepKey, serviceSuspended: false },
        });
        fired++;
      }
      return { data: { evaluatedInvoices: openInvoices.length, eventsFired: fired, servicesSuspended: 0 } };
    });
  }

  private serializeInvoice(inv: {
    id: string;
    invoiceNumber: string;
    docType: string;
    arising: string;
    status: string;
    subscriberId: string;
    subscriptionId: string | null;
    partnerId: string | null;
    periodKey: string | null;
    netAmountMinor: bigint;
    taxAmountMinor: bigint;
    totalAmountMinor: bigint;
    currency: string;
    taxMode: string;
    taxRateSnapshot: unknown;
    dueDate: Date;
    issuedAt: Date | null;
    postedJournalId: string | null;
    writtenOffAt: Date | null;
    writeOffReason: string | null;
    allocations?: Array<{ amountMinor: bigint }>;
    lines?: Array<{
      id: string;
      description: string;
      quantity: number;
      unitPriceMinor: bigint;
      netMinor: bigint;
      taxMinor: bigint;
      totalMinor: bigint;
    }>;
  }) {
    const paidMinor = (inv.allocations ?? []).reduce((sum, a) => sum + a.amountMinor, 0n);
    const outstandingMinor = inv.totalAmountMinor > paidMinor ? inv.totalAmountMinor - paidMinor : 0n;
    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      docType: inv.docType,
      arising: inv.arising,
      status: inv.status,
      subscriberId: inv.subscriberId,
      subscriptionId: inv.subscriptionId,
      partnerId: inv.partnerId,
      periodKey: inv.periodKey,
      netAmountMinor: inv.netAmountMinor.toString(),
      taxAmountMinor: inv.taxAmountMinor.toString(),
      totalAmountMinor: inv.totalAmountMinor.toString(),
      paidMinor: paidMinor.toString(),
      outstandingMinor: outstandingMinor.toString(),
      currency: inv.currency,
      taxMode: inv.taxMode,
      taxRateSnapshot: inv.taxRateSnapshot,
      dueDate: inv.dueDate.toISOString().slice(0, 10),
      issuedAt: inv.issuedAt?.toISOString() ?? null,
      postedJournalId: inv.postedJournalId,
      writtenOffAt: inv.writtenOffAt?.toISOString() ?? null,
      writeOffReason: inv.writeOffReason,
      lines: (inv.lines ?? []).map((l) => ({
        id: l.id,
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor.toString(),
        netMinor: l.netMinor.toString(),
        taxMinor: l.taxMinor.toString(),
        totalMinor: l.totalMinor.toString(),
      })),
    };
  }
}
