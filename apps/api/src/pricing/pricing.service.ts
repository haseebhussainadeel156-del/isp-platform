import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { TENANT_SETTING_DEFAULTS } from '@isp/config';
import {
  BelowCostPriceError,
  calculatePricingPreview,
  computeProratedActivation,
  resolveEffectivePrice,
  type CurrencyRoundingPolicy,
} from '@isp/domain';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { DatabaseService } from '../database/database.module';

export const createResellerAssignmentSchema = z.object({
  resellerRef: z.string().uuid(),
  packageId: z.string().uuid(),
  wholesaleMinor: z.coerce.bigint().min(0n),
  resellerRetailMinor: z.coerce.bigint().min(0n).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
  reason: z.string().trim().max(400).nullable().optional(),
});

export const createCustomerAgreementSchema = z.object({
  subscriberRef: z.string().uuid(),
  packageId: z.string().uuid(),
  resellerRef: z.string().uuid().nullable().optional(),
  agreedRetailMinor: z.coerce.bigint().min(0n),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
  isAdminOverride: z.boolean().default(false),
  overrideReason: z.string().trim().max(400).nullable().optional(),
});

export const resolvePriceSchema = z.object({
  packageId: z.string().uuid(),
  resellerRef: z.string().uuid().nullable().optional(),
  subscriberRef: z.string().uuid().nullable().optional(),
  asOfIso: z.string().datetime({ offset: true }).optional(),
  days: z.number().int().min(1).max(365).default(30),
  enforceStepOverride: z.boolean().optional(),
  priceStepMinorOverride: z.coerce.bigint().min(1n).optional(),
  decimalsOverride: z.number().int().min(0).max(4).optional(),
  isAdminOverride: z.boolean().default(false),
  overrideReason: z.string().trim().max(400).nullable().optional(),
});

export const proratePreviewSchema = z.object({
  monthlyRetailMinor: z.coerce.bigint().min(0n),
  monthlyWholesaleMinor: z.coerce.bigint().min(0n),
  days: z.number().int().min(1).max(365),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  decimals: z.number().int().min(0).max(4).default(2),
  enforceStep: z.boolean().default(false),
  priceStepMinor: z.coerce.bigint().min(1n).default(1n),
});

@Injectable()
export class PricingService {
  constructor(private readonly db: DatabaseService) {}

  async listResellerAssignments(auth: AuthContext, filter: { resellerRef?: string; packageId?: string }) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.resellerPackageAssignment.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(filter.resellerRef ? { resellerRef: filter.resellerRef } : {}),
          ...(filter.packageId ? { packageId: filter.packageId } : {}),
        },
        include: { package: { select: { id: true, code: true, name: true } } },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      });
      return {
        data: rows.map((r) => ({
          id: r.id,
          resellerRef: r.resellerRef,
          packageId: r.packageId,
          packageCode: r.package.code,
          packageName: r.package.name,
          wholesaleMinor: r.wholesaleMinor.toString(),
          resellerRetailMinor: r.resellerRetailMinor !== null ? r.resellerRetailMinor.toString() : null,
          currency: r.currency,
          effectiveFrom: r.effectiveFrom.toISOString(),
          effectiveTo: r.effectiveTo?.toISOString() ?? null,
          reason: r.reason,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }

  async createResellerAssignment(auth: AuthContext, input: z.infer<typeof createResellerAssignmentSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: input.resellerRef, tenantId: auth.tenantId! },
        select: { id: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner does not exist in this workspace.');

      const pkg = await tx.package.findFirst({
        where: { id: input.packageId, tenantId: auth.tenantId! },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

      const activeVersion = pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0];
      if (activeVersion && activeVersion.currency !== input.currency) {
        throw Errors.conflict(
          'CURRENCY_MISMATCH',
          `Assignment currency (${input.currency}) must match package currency (${activeVersion.currency}).`,
        );
      }
      if (activeVersion && input.wholesaleMinor < activeVersion.baseCostMinor) {
        throw Errors.conflict(
          'WHOLESALE_BELOW_BASE_COST',
          `Wholesale rate (${input.wholesaleMinor}) cannot be below package base cost (${activeVersion.baseCostMinor}).`,
        );
      }

      if (
        input.resellerRetailMinor !== null &&
        input.resellerRetailMinor !== undefined &&
        input.resellerRetailMinor < input.wholesaleMinor
      ) {
        throw Errors.conflict(
          'RETAIL_BELOW_WHOLESALE',
          `Reseller assigned retail (${input.resellerRetailMinor}) cannot be below reseller wholesale (${input.wholesaleMinor}).`,
        );
      }

      const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
      const effectiveTo = input.effectiveTo ? new Date(input.effectiveTo) : null;
      if (effectiveTo && effectiveTo <= effectiveFrom) {
        throw Errors.validation('effectiveTo must be later than effectiveFrom.');
      }

      const created = await tx.resellerPackageAssignment.create({
        data: {
          tenantId: auth.tenantId!,
          resellerRef: input.resellerRef,
          packageId: pkg.id,
          wholesaleMinor: input.wholesaleMinor,
          resellerRetailMinor: input.resellerRetailMinor ?? null,
          currency: input.currency,
          effectiveFrom,
          effectiveTo,
          reason: input.reason ?? null,
          createdByUserId: auth.userId,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'pricing.reseller_assigned',
        resourceType: 'reseller_package_assignment',
        resourceId: created.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          resellerRef: created.resellerRef,
          packageId: created.packageId,
          wholesaleMinor: created.wholesaleMinor.toString(),
          resellerRetailMinor: created.resellerRetailMinor?.toString() ?? null,
          currency: created.currency,
        },
      });
      return {
        data: {
          id: created.id,
          resellerRef: created.resellerRef,
          packageId: created.packageId,
          wholesaleMinor: created.wholesaleMinor.toString(),
          resellerRetailMinor: created.resellerRetailMinor !== null ? created.resellerRetailMinor.toString() : null,
          currency: created.currency,
          effectiveFrom: created.effectiveFrom.toISOString(),
          effectiveTo: created.effectiveTo?.toISOString() ?? null,
          reason: created.reason,
          createdAt: created.createdAt.toISOString(),
        },
      };
    });
  }

  async listCustomerAgreements(auth: AuthContext, filter: { subscriberRef?: string; packageId?: string }) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.customerPriceAgreement.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(filter.subscriberRef ? { subscriberRef: filter.subscriberRef } : {}),
          ...(filter.packageId ? { packageId: filter.packageId } : {}),
        },
        include: { package: { select: { id: true, code: true, name: true } } },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      });
      return {
        data: rows.map((r) => ({
          id: r.id,
          subscriberRef: r.subscriberRef,
          packageId: r.packageId,
          packageCode: r.package.code,
          packageName: r.package.name,
          resellerRef: r.resellerRef,
          agreedRetailMinor: r.agreedRetailMinor.toString(),
          currency: r.currency,
          effectiveFrom: r.effectiveFrom.toISOString(),
          effectiveTo: r.effectiveTo?.toISOString() ?? null,
          isAdminOverride: r.isAdminOverride,
          overrideReason: r.overrideReason,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }

  async createCustomerAgreement(auth: AuthContext, input: z.infer<typeof createCustomerAgreementSchema>) {
    if (input.isAdminOverride && !auth.currentPermissions.has('catalog.price.override')) {
      throw Errors.forbidden(
        'PRICE_OVERRIDE_FORBIDDEN',
        'You need the catalog.price.override permission to set a below-cost customer price.',
      );
    }

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const subscriber = await tx.subscriber.findFirst({
        where: { id: input.subscriberRef, tenantId: auth.tenantId! },
        select: { id: true },
      });
      if (!subscriber) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber does not exist in this workspace.');

      const pkg = await tx.package.findFirst({
        where: { id: input.packageId, tenantId: auth.tenantId! },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

      const activeVersion = pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0];
      if (!activeVersion) throw Errors.badRequest('PACKAGE_HAS_NO_VERSION', 'Package has no version defined.');
      if (activeVersion.currency !== input.currency) {
        throw Errors.conflict(
          'CURRENCY_MISMATCH',
          `Agreement currency (${input.currency}) must match package currency (${activeVersion.currency}).`,
        );
      }

      const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
      const effectiveTo = input.effectiveTo ? new Date(input.effectiveTo) : null;
      if (effectiveTo && effectiveTo <= effectiveFrom) {
        throw Errors.validation('effectiveTo must be later than effectiveFrom.');
      }

      let resellerWholesaleMinor: bigint | null = null;
      let resellerAssignedRetailMinor: bigint | null = null;
      if (input.resellerRef) {
        const assignment = await tx.resellerPackageAssignment.findFirst({
          where: {
            tenantId: auth.tenantId!,
            resellerRef: input.resellerRef,
            packageId: pkg.id,
            effectiveFrom: { lte: effectiveFrom },
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveFrom } }],
          },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        });
        if (assignment) {
          resellerWholesaleMinor = assignment.wholesaleMinor;
          resellerAssignedRetailMinor = assignment.resellerRetailMinor;
        }
      }

      let resolved;
      try {
        resolved = resolveEffectivePrice({
          packageStandardRetailMinor: activeVersion.standardRetailMinor,
          resellerWholesaleMinor,
          resellerAssignedRetailMinor,
          customerAgreedRetailMinor: input.agreedRetailMinor,
          isAdminOverride: input.isAdminOverride,
          overrideReason: input.overrideReason,
        });
      } catch (err) {
        if (err instanceof BelowCostPriceError) {
          throw Errors.forbidden('BELOW_COST_PRICE_BLOCKED', err.message);
        }
        throw err;
      }

      const created = await tx.customerPriceAgreement.create({
        data: {
          tenantId: auth.tenantId!,
          subscriberRef: input.subscriberRef,
          packageId: pkg.id,
          resellerRef: input.resellerRef ?? null,
          agreedRetailMinor: input.agreedRetailMinor,
          currency: input.currency,
          effectiveFrom,
          effectiveTo,
          isAdminOverride: resolved.overrideApplied,
          overrideReason: resolved.overrideReason,
          createdByUserId: auth.userId,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: resolved.overrideApplied ? 'pricing.below_cost_override' : 'pricing.customer_agreement_created',
        resourceType: 'customer_price_agreement',
        resourceId: created.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          subscriberRef: created.subscriberRef,
          packageId: created.packageId,
          resellerRef: created.resellerRef,
          agreedRetailMinor: created.agreedRetailMinor.toString(),
          floorMinor: resolved.floorMinor.toString(),
          belowCost: resolved.belowCost,
          overrideApplied: resolved.overrideApplied,
          overrideReason: resolved.overrideReason,
        },
      });

      return {
        data: {
          id: created.id,
          subscriberRef: created.subscriberRef,
          packageId: created.packageId,
          resellerRef: created.resellerRef,
          agreedRetailMinor: created.agreedRetailMinor.toString(),
          currency: created.currency,
          effectiveFrom: created.effectiveFrom.toISOString(),
          effectiveTo: created.effectiveTo?.toISOString() ?? null,
          isAdminOverride: created.isAdminOverride,
          overrideReason: created.overrideReason,
          floorMinor: resolved.floorMinor.toString(),
          belowCost: resolved.belowCost,
          createdAt: created.createdAt.toISOString(),
        },
      };
    });
  }

  async resolve(auth: AuthContext, input: z.infer<typeof resolvePriceSchema>) {
    if (input.isAdminOverride && !auth.currentPermissions.has('catalog.price.override')) {
      throw Errors.forbidden(
        'PRICE_OVERRIDE_FORBIDDEN',
        'You need the catalog.price.override permission to preview a below-cost override.',
      );
    }

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      if (input.subscriberRef) {
        const subscriber = await tx.subscriber.findFirst({
          where: { id: input.subscriberRef, tenantId: auth.tenantId! },
          select: { id: true },
        });
        if (!subscriber) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber does not exist in this workspace.');
      }

      const pkg = await tx.package.findFirst({
        where: { id: input.packageId, tenantId: auth.tenantId! },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

      const activeVersion = pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0];
      if (!activeVersion) throw Errors.badRequest('PACKAGE_HAS_NO_VERSION', 'Package has no version defined.');

      const asOf = input.asOfIso ? new Date(input.asOfIso) : new Date();

      const [resellerAssignment, customerAgreement, settingRows] = await Promise.all([
        input.resellerRef
          ? tx.resellerPackageAssignment.findFirst({
              where: {
                tenantId: auth.tenantId!,
                resellerRef: input.resellerRef,
                packageId: pkg.id,
                effectiveFrom: { lte: asOf },
                OR: [{ effectiveTo: null }, { effectiveTo: { gt: asOf } }],
              },
              orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
            })
          : null,
        input.subscriberRef
          ? tx.customerPriceAgreement.findFirst({
              where: {
                tenantId: auth.tenantId!,
                subscriberRef: input.subscriberRef,
                packageId: pkg.id,
                OR: [
                  { resellerRef: input.resellerRef ?? null },
                  { resellerRef: null },
                ],
                effectiveFrom: { lte: asOf },
                AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gt: asOf } }] }],
              },
              orderBy: [{ resellerRef: 'desc' }, { effectiveFrom: 'desc' }, { createdAt: 'desc' }],
            })
          : null,
        tx.setting.findMany({
          where: {
            tenantId: auth.tenantId!,
            key: { in: ['tenant.currency', 'billing.currency_decimals', 'billing.enforce_price_step', 'billing.price_step'] },
          },
        }),
      ]);

      const map = new Map(settingRows.map((s) => [s.key, s.value]));
      const policy: CurrencyRoundingPolicy = {
        currency: activeVersion.currency || String(map.get('tenant.currency') ?? TENANT_SETTING_DEFAULTS['tenant.currency']),
        decimals:
          input.decimalsOverride ??
          (typeof map.get('billing.currency_decimals') === 'number'
            ? (map.get('billing.currency_decimals') as number)
            : TENANT_SETTING_DEFAULTS['billing.currency_decimals']),
        enforceStep:
          input.enforceStepOverride ??
          (typeof map.get('billing.enforce_price_step') === 'boolean'
            ? (map.get('billing.enforce_price_step') as boolean)
            : TENANT_SETTING_DEFAULTS['billing.enforce_price_step']),
        priceStepMinor:
          input.priceStepMinorOverride ??
          BigInt(
            typeof map.get('billing.price_step') === 'number' &&
              Number.isInteger(map.get('billing.price_step')) &&
              (map.get('billing.price_step') as number) >= 1
              ? (map.get('billing.price_step') as number)
              : TENANT_SETTING_DEFAULTS['billing.price_step'],
          ),
      };

      let calc;
      try {
        calc = calculatePricingPreview(
          {
            packageStandardRetailMinor: activeVersion.standardRetailMinor,
            resellerWholesaleMinor: resellerAssignment?.wholesaleMinor ?? null,
            resellerAssignedRetailMinor: resellerAssignment?.resellerRetailMinor ?? null,
            customerAgreedRetailMinor: customerAgreement?.agreedRetailMinor ?? null,
            isAdminOverride: input.isAdminOverride || Boolean(customerAgreement?.isAdminOverride),
            overrideReason: input.overrideReason ?? customerAgreement?.overrideReason ?? null,
          },
          input.days,
          policy,
        );
      } catch (err) {
        if (err instanceof BelowCostPriceError) {
          throw Errors.forbidden('BELOW_COST_PRICE_BLOCKED', err.message);
        }
        throw err;
      }

      return {
        data: {
          packageId: pkg.id,
          packageVersionId: activeVersion.id,
          currency: calc.currency,
          days: calc.days,
          enforceStep: policy.enforceStep,
          priceStepMinor: policy.priceStepMinor.toString(),
          decimals: policy.decimals,
          source: calc.resolved.source,
          monthlyRetailMinor: calc.resolved.retailMinor.toString(),
          monthlyFloorMinor: calc.resolved.floorMinor.toString(),
          belowCost: calc.resolved.belowCost,
          overrideApplied: calc.resolved.overrideApplied,
          overrideReason: calc.resolved.overrideReason,
          proration: {
            walletDeductionMinor: calc.proration.walletDeductionMinor.toString(),
            exactRetailMinor: calc.proration.exactRetailMinor.toString(),
            suggestedCustomerMinor: calc.proration.suggestedCustomerMinor.toString(),
            floorApplied: calc.proration.floorApplied,
          },
        },
      };
    });
  }

  prorate(input: z.infer<typeof proratePreviewSchema>) {
    const policy: CurrencyRoundingPolicy = {
      currency: input.currency,
      decimals: input.decimals,
      enforceStep: input.enforceStep,
      priceStepMinor: input.priceStepMinor,
    };
    const result = computeProratedActivation(
      input.monthlyRetailMinor,
      input.monthlyWholesaleMinor,
      input.days,
      policy,
    );
    return {
      data: {
        currency: policy.currency,
        days: input.days,
        decimals: policy.decimals,
        enforceStep: policy.enforceStep,
        priceStepMinor: policy.priceStepMinor.toString(),
        walletDeductionMinor: result.walletDeductionMinor.toString(),
        exactRetailMinor: result.exactRetailMinor.toString(),
        suggestedCustomerMinor: result.suggestedCustomerMinor.toString(),
        floorApplied: result.floorApplied,
      },
    };
  }
}
