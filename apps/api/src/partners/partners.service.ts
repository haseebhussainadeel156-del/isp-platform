import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { TENANT_SETTING_DEFAULTS } from '@isp/config';
import type { Prisma } from '@isp/database';
import {
  validatePartnerParentTier,
  validateWholeRateChain,
  wouldCreatePartnerCycle,
  type PartnerTier,
  type RateChainLink,
} from '@isp/domain';
import { ROOT_TEMPLATE_CODE } from '@isp/rbac';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';
import { PARTNER_TAX_MODE_SETTING_KEY } from '../platform/tenant.service';

export const partnerTaxComponentSchema = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(100),
  rateBps: z.number().int().min(0).max(10000),
  mode: z.enum(['EXCLUSIVE', 'INCLUSIVE']),
  priority: z.number().int().min(0).max(100),
  roundingMode: z.enum(['HALF_UP', 'HALF_EVEN', 'TRUNCATE']).default('HALF_UP'),
  appliesTo: z.array(z.enum(['RECURRING', 'ONE_TIME', 'FEE'])).min(1),
});

export const updatePartnerTaxConfigSchema = z.object({
  registrationNumber: z.string().trim().max(80).nullable().optional(),
  taxExempt: z.boolean().default(false),
  compound: z.boolean().default(false),
  components: z.array(partnerTaxComponentSchema).max(20).default([]),
});

export function partnerTaxSettingKey(partnerId: string): string {
  return `partner.${partnerId}.tax_config`;
}

export function partnerControlsSettingKey(partnerId: string): string {
  return `partner.${partnerId}.controls`;
}

export const partnerControlsSchema = z.object({
  allowCreateCustomer: z.boolean().default(false),
  allowEditCustomer: z.boolean().default(false),
  allowDeleteCustomer: z.boolean().default(false),
  allowSetPackage: z.boolean().default(false),
  allowCustomExpiry: z.boolean().default(false),
  allowConnectionStatus: z.boolean().default(false),
  allowCreateDealer: z.boolean().default(false),
  allowDeleteDealer: z.boolean().default(false),
  allowCreateSubDealer: z.boolean().default(false),
  allowDeleteSubDealer: z.boolean().default(false),
  limitCustomersEnabled: z.boolean().default(false),
  maxCustomers: z.number().int().min(0).max(1_000_000).nullable().optional(),
  limitDealersEnabled: z.boolean().default(false),
  maxDealers: z.number().int().min(0).max(100_000).nullable().optional(),
  limitSubDealersEnabled: z.boolean().default(false),
  maxSubDealers: z.number().int().min(0).max(100_000).nullable().optional(),
  applyToSubPartners: z.boolean().default(false),
});

export type PartnerControls = z.infer<typeof partnerControlsSchema>;

export const DEFAULT_PARTNER_CONTROLS: PartnerControls = {
  allowCreateCustomer: false,
  allowEditCustomer: false,
  allowDeleteCustomer: false,
  allowSetPackage: false,
  allowCustomExpiry: false,
  allowConnectionStatus: false,
  allowCreateDealer: false,
  allowDeleteDealer: false,
  allowCreateSubDealer: false,
  allowDeleteSubDealer: false,
  limitCustomersEnabled: false,
  maxCustomers: null,
  limitDealersEnabled: false,
  maxDealers: null,
  limitSubDealersEnabled: false,
  maxSubDealers: null,
  applyToSubPartners: false,
};

export const createPartnerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,24}$/, 'Use 2-24 letters, digits, hyphen, or underscore.'),
  tier: z.enum(['FRANCHISE', 'DEALER', 'SUB_DEALER']),
  parentPartnerId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  membershipId: z.string().uuid().nullable().optional(),
  contactEmail: z.string().trim().email().nullable().optional().or(z.literal('')),
  contactPhone: z.string().trim().max(40).nullable().optional(),
  secondaryPhone: z.string().trim().max(40).nullable().optional(),
  companyName: z.string().trim().max(160).nullable().optional(),
  ownerName: z.string().trim().max(120).nullable().optional(),
  identityNumber: z.string().trim().max(60).nullable().optional(),
  taxNumber: z.string().trim().max(60).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'INACTIVE']).optional(),
  iouCapMinor: z.coerce.bigint().min(0n).optional(),
  /** Defaults to the ISP workspace's `tenant.currency` setting when omitted. */
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
});

export const updatePartnerSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'INACTIVE']).optional(),
    branchId: z.string().uuid().nullable().optional(),
    membershipId: z.string().uuid().nullable().optional(),
    contactEmail: z.string().trim().email().nullable().optional().or(z.literal('')),
    contactPhone: z.string().trim().max(40).nullable().optional(),
    secondaryPhone: z.string().trim().max(40).nullable().optional(),
    companyName: z.string().trim().max(160).nullable().optional(),
    ownerName: z.string().trim().max(120).nullable().optional(),
    identityNumber: z.string().trim().max(60).nullable().optional(),
    taxNumber: z.string().trim().max(60).nullable().optional(),
    city: z.string().trim().max(80).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    iouCapMinor: z.coerce.bigint().min(0n).optional(),
    /** Rejected for resellers: lineage is immutable to resellers (WS-PRO-001). */
    parentPartnerId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const reassignParentSchema = z.object({
  newParentPartnerId: z.string().uuid().nullable(),
  reason: z.string().trim().min(3).max(400),
});

export const assignPartnerPackageSchema = z.object({
  packageId: z.string().uuid(),
  wholesaleMinor: z.coerce.bigint().min(0n),
  resellerRetailMinor: z.coerce.bigint().min(0n).nullable().optional(),
  /** Defaults to the ISP workspace's `tenant.currency` setting when omitted. */
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
  reason: z.string().trim().max(400).nullable().optional(),
});

export const updatePartnerAssignmentSchema = z
  .object({
    wholesaleMinor: z.coerce.bigint().min(0n).optional(),
    resellerRetailMinor: z.coerce.bigint().min(0n).nullable().optional(),
    effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
    reason: z.string().trim().max(400).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

function toPartnerDto(p: {
  id: string;
  parentPartnerId: string | null;
  tier: string;
  code: string;
  name: string;
  status: string;
  branchId: string | null;
  membershipId: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  secondaryPhone: string | null;
  companyName: string | null;
  ownerName: string | null;
  identityNumber: string | null;
  taxNumber: string | null;
  city: string | null;
  address: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: p.id,
    parentPartnerId: p.parentPartnerId,
    tier: p.tier,
    code: p.code,
    name: p.name,
    status: p.status,
    branchId: p.branchId,
    membershipId: p.membershipId,
    contactEmail: p.contactEmail,
    contactPhone: p.contactPhone,
    secondaryPhone: p.secondaryPhone,
    companyName: p.companyName,
    ownerName: p.ownerName,
    identityNumber: p.identityNumber,
    taxNumber: p.taxNumber,
    city: p.city,
    address: p.address,
    notes: p.notes,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export const setPartnerAreasSchema = z.object({
  areaIds: z.array(z.string().uuid()).max(500),
});

@Injectable()
export class PartnersService {
  constructor(private readonly db: DatabaseService) {}

  async list(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partners = await tx.partner.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
          ...(auth.partnerScopeIds ? { id: { in: auth.partnerScopeIds } } : {}),
        },
        include: { wallet: { select: { id: true, currency: true, availableBalanceMinor: true, pendingBalanceMinor: true, heldBalanceMinor: true, iouBalanceMinor: true, iouCapMinor: true, loanBalanceMinor: true } } },
        orderBy: [{ tier: 'asc' }, { name: 'asc' }],
      });
      return {
        data: partners.map((p) => ({
          ...toPartnerDto(p),
          wallet: p.wallet
            ? {
                id: p.wallet.id,
                currency: p.wallet.currency,
                availableBalanceMinor: p.wallet.availableBalanceMinor.toString(),
                pendingBalanceMinor: p.wallet.pendingBalanceMinor.toString(),
                heldBalanceMinor: p.wallet.heldBalanceMinor.toString(),
                iouBalanceMinor: p.wallet.iouBalanceMinor.toString(),
                iouCapMinor: p.wallet.iouCapMinor.toString(),
                loanBalanceMinor: p.wallet.loanBalanceMinor.toString(),
              }
            : null,
        })),
      };
    });
  }

  async tree(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.partner.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
          ...(auth.partnerScopeIds ? { id: { in: auth.partnerScopeIds } } : {}),
        },
        include: { wallet: { select: { currency: true, availableBalanceMinor: true } } },
        orderBy: [{ tier: 'asc' }, { name: 'asc' }],
      });
      type Node = ReturnType<typeof toPartnerDto> & {
        wallet?: { currency: string; availableBalanceMinor: string } | null;
        children: Node[];
      };
      const byId = new Map<string, Node>(
        rows.map((r) => [
          r.id,
          {
            ...toPartnerDto(r),
            wallet: r.wallet
              ? { currency: r.wallet.currency, availableBalanceMinor: r.wallet.availableBalanceMinor.toString() }
              : null,
            children: [],
          },
        ]),
      );
      const roots: Node[] = [];
      for (const node of byId.values()) {
        if (node.parentPartnerId && byId.has(node.parentPartnerId)) {
          byId.get(node.parentPartnerId)!.children.push(node);
        } else {
          roots.push(node);
        }
      }
      return { data: roots };
    });
  }

  async getOne(auth: AuthContext, id: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(id)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot view a partner outside your hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        include: {
          wallet: true,
          parent: { select: { id: true, name: true, code: true, tier: true } },
          children: {
            select: {
              id: true,
              name: true,
              code: true,
              tier: true,
              status: true,
              wallet: { select: { currency: true, availableBalanceMinor: true, iouBalanceMinor: true, loanBalanceMinor: true } },
            },
            orderBy: [{ tier: 'asc' }, { name: 'asc' }],
          },
        },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      const [subscriberCount, assignmentCount, taxModeRow, overrideRow, branch, membership] = await Promise.all([
        tx.subscriber.count({
          where: {
            tenantId: auth.tenantId!,
            partnerRef: partner.id,
            ...(auth.branchId ? { branchId: auth.branchId } : {}),
          },
        }),
        tx.resellerPackageAssignment.count({
          where: {
            tenantId: auth.tenantId!,
            resellerRef: partner.id,
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }],
          },
        }),
        tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: PARTNER_TAX_MODE_SETTING_KEY } },
          select: { value: true },
        }),
        tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: partnerTaxSettingKey(partner.id) } },
          select: { value: true },
        }),
        partner.branchId
          ? tx.branch.findFirst({ where: { id: partner.branchId, tenantId: auth.tenantId! }, select: { id: true, name: true, code: true } })
          : null,
        partner.membershipId
          ? tx.userMembership.findFirst({
              where: { id: partner.membershipId, tenantId: auth.tenantId! },
              select: { id: true, user: { select: { name: true, email: true } } },
            })
          : null,
      ]);
      const taxMode = taxModeRow?.value === 'PARTNER_OVERRIDE' ? 'PARTNER_OVERRIDE' : 'TENANT_ONLY';
      return {
        data: {
          ...toPartnerDto(partner),
          branch,
          membership: membership ? { id: membership.id, name: membership.user.name, email: membership.user.email } : null,
          parent: partner.parent,
          children: partner.children.map((c) => ({
            id: c.id,
            name: c.name,
            code: c.code,
            tier: c.tier,
            status: c.status,
            wallet: c.wallet
              ? {
                  currency: c.wallet.currency,
                  availableBalanceMinor: c.wallet.availableBalanceMinor.toString(),
                  iouBalanceMinor: c.wallet.iouBalanceMinor.toString(),
                  loanBalanceMinor: c.wallet.loanBalanceMinor.toString(),
                }
              : null,
          })),
          subscriberCount,
          assignmentCount,
          taxMode,
          hasTaxOverride: Boolean(overrideRow),
          wallet: partner.wallet
            ? {
                id: partner.wallet.id,
                currency: partner.wallet.currency,
                availableBalanceMinor: partner.wallet.availableBalanceMinor.toString(),
                pendingBalanceMinor: partner.wallet.pendingBalanceMinor.toString(),
                heldBalanceMinor: partner.wallet.heldBalanceMinor.toString(),
                iouBalanceMinor: partner.wallet.iouBalanceMinor.toString(),
                iouCapMinor: partner.wallet.iouCapMinor.toString(),
                loanBalanceMinor: partner.wallet.loanBalanceMinor.toString(),
              }
            : null,
        },
      };
    });
  }

  async listSubscribers(auth: AuthContext, id: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(id)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot view subscribers outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      const rows = await tx.subscriber.findMany({
        where: {
          tenantId: auth.tenantId!,
          partnerRef: partner.id,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
        },
        select: {
          id: true,
          reference: true,
          displayName: true,
          phone: true,
          email: true,
          status: true,
          _count: { select: { services: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return {
        data: rows.map((s) => ({
          id: s.id,
          reference: s.reference,
          displayName: s.displayName,
          phone: s.phone,
          email: s.email,
          status: s.status,
          serviceCount: s._count.services,
        })),
      };
    });
  }

  async getTaxConfig(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true, name: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      const [taxModeRow, overrideRow, tenantTaxRow] = await Promise.all([
        tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: PARTNER_TAX_MODE_SETTING_KEY } },
          select: { value: true },
        }),
        tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: partnerTaxSettingKey(partner.id) } },
          select: { value: true, updatedAt: true },
        }),
        tx.taxConfig.findUnique({ where: { tenantId: auth.tenantId! } }),
      ]);
      const taxMode = taxModeRow?.value === 'PARTNER_OVERRIDE' ? 'PARTNER_OVERRIDE' : 'TENANT_ONLY';
      const tenantDefault = tenantTaxRow
        ? {
            registrationNumber: tenantTaxRow.registrationNumber,
            compound: tenantTaxRow.compound,
            components: (tenantTaxRow.components as unknown[]) ?? [],
          }
        : { registrationNumber: null, compound: false, components: [] };
      const override = overrideRow?.value ? (overrideRow.value as Record<string, unknown>) : null;
      return {
        data: {
          partnerId: partner.id,
          taxMode,
          usingOverride: taxMode === 'PARTNER_OVERRIDE' && Boolean(override),
          override,
          tenantDefault,
        },
      };
    });
  }

  async updateTaxConfig(auth: AuthContext, id: string, input: z.infer<typeof updatePartnerTaxConfigSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true, name: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      const taxModeRow = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: PARTNER_TAX_MODE_SETTING_KEY } },
        select: { value: true },
      });
      if (taxModeRow?.value !== 'PARTNER_OVERRIDE') {
        throw Errors.forbidden(
          'PARTNER_TAX_OVERRIDE_DISABLED',
          'Per-partner tax overrides are disabled for this ISP. Ask the Platform Owner to enable PARTNER_OVERRIDE mode.',
        );
      }
      const key = partnerTaxSettingKey(partner.id);
      const saved = await tx.setting.upsert({
        where: { tenantId_key: { tenantId: auth.tenantId!, key } },
        create: {
          tenantId: auth.tenantId!,
          key,
          value: input as unknown as Prisma.InputJsonValue,
          updatedByUserId: auth.userId,
        },
        update: {
          value: input as unknown as Prisma.InputJsonValue,
          updatedByUserId: auth.userId,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.tax_config_updated',
        resourceType: 'partner',
        resourceId: partner.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          taxExempt: input.taxExempt,
          compound: input.compound,
          componentCount: input.components.length,
        },
      });
      return { data: { partnerId: partner.id, override: saved.value, updatedAt: saved.updatedAt.toISOString() } };
    });
  }

  async getControls(auth: AuthContext, partnerId: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot view settings outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId! },
        select: { id: true, name: true, tier: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const [row, customerCount, dealerCount, subDealerCount] = await Promise.all([
        tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: partnerControlsSettingKey(partnerId) } },
          select: { value: true },
        }),
        tx.subscriber.count({ where: { tenantId: auth.tenantId!, partnerRef: partnerId } }),
        tx.partner.count({ where: { tenantId: auth.tenantId!, parentPartnerId: partnerId, tier: 'DEALER' } }),
        tx.partner.count({ where: { tenantId: auth.tenantId!, parentPartnerId: partnerId, tier: 'SUB_DEALER' } }),
      ]);

      const parsed = partnerControlsSchema.safeParse(row?.value ?? {});
      const controls: PartnerControls = parsed.success ? parsed.data : { ...DEFAULT_PARTNER_CONTROLS };

      return {
        data: {
          partnerId: partner.id,
          partnerName: partner.name,
          tier: partner.tier,
          controls,
          usage: {
            customers: customerCount,
            dealers: dealerCount,
            subDealers: subDealerCount,
          },
        },
      };
    });
  }

  async updateControls(auth: AuthContext, partnerId: string, input: PartnerControls) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot update settings outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId! },
        select: { id: true, name: true, tier: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const targetIds: string[] = [partnerId];
      if (input.applyToSubPartners) {
        const allPartners = await tx.partner.findMany({
          where: { tenantId: auth.tenantId! },
          select: { id: true, parentPartnerId: true },
        });
        const queue = [partnerId];
        const visited = new Set([partnerId]);
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const p of allPartners) {
            if (p.parentPartnerId === cur && !visited.has(p.id)) {
              visited.add(p.id);
              targetIds.push(p.id);
              queue.push(p.id);
            }
          }
        }
      }

      for (const tid of targetIds) {
        const key = partnerControlsSettingKey(tid);
        await tx.setting.upsert({
          where: { tenantId_key: { tenantId: auth.tenantId!, key } },
          create: {
            tenantId: auth.tenantId!,
            key,
            value: input as unknown as Prisma.InputJsonValue,
            updatedByUserId: auth.userId,
          },
          update: {
            value: input as unknown as Prisma.InputJsonValue,
            updatedByUserId: auth.userId,
          },
        });
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.controls_updated',
        resourceType: 'partner',
        resourceId: partnerId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { appliedCount: targetIds.length, applyToSubPartners: input.applyToSubPartners },
      });

      return { data: { updated: true, appliedCount: targetIds.length, controls: input } };
    });
  }

  async clearTaxConfig(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      await tx.setting.deleteMany({
        where: { tenantId: auth.tenantId!, key: partnerTaxSettingKey(partner.id) },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.tax_config_cleared',
        resourceType: 'partner',
        resourceId: partner.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
      });
      return { data: { partnerId: partner.id, cleared: true } };
    });
  }

  async create(auth: AuthContext, input: z.infer<typeof createPartnerSchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        if (auth.partnerScopeIds) {
          if (!input.parentPartnerId || !auth.partnerScopeIds.includes(input.parentPartnerId)) {
            throw Errors.forbidden(
              'PARTNER_SCOPE_EXCEEDED',
              'Partner logins can only create downline partners under their own partner hierarchy.',
            );
          }
        }
        let parentTier: PartnerTier | null = null;
        if (input.parentPartnerId) {
          const parent = await tx.partner.findFirst({
            where: { id: input.parentPartnerId, tenantId: auth.tenantId! },
          });
          if (!parent) {
            throw Errors.badRequest('PARTNER_PARENT_NOT_FOUND', 'Parent partner does not exist in this workspace.');
          }
          parentTier = parent.tier as PartnerTier;
        }

        const tierCheck = validatePartnerParentTier(parentTier, input.tier);
        if (!tierCheck.ok) {
          throw Errors.conflict('INVALID_PARTNER_TIER', tierCheck.message);
        }

        const currencySetting = input.currency
          ? null
          : await tx.setting.findUnique({
              where: { tenantId_key: { tenantId: auth.tenantId!, key: 'tenant.currency' } },
              select: { value: true },
            });
        const walletCurrency =
          input.currency ??
          (typeof currencySetting?.value === 'string' && /^[A-Z]{3}$/i.test(currencySetting.value)
            ? currencySetting.value.toUpperCase()
            : 'USD');

        if (input.membershipId) {
          const mem = await tx.userMembership.findFirst({
            where: { id: input.membershipId, tenantId: auth.tenantId! },
            select: { id: true, parentMembershipId: true, roleTemplateCode: true },
          });
          if (!mem) throw Errors.badRequest('STAFF_NOT_FOUND', 'Staff account does not exist in this workspace.');
          if (mem.parentMembershipId === null || mem.roleTemplateCode === ROOT_TEMPLATE_CODE) {
            throw Errors.conflict(
              'ISP_OWNER_CANNOT_LINK_AS_PARTNER_STAFF',
              'The ISP Owner cannot be assigned as staff of a partner. Choose a staff member instead.',
            );
          }
        }

        // Enforce parent partner Dealer / Sub-Dealer limits strictly (even for ISP Owner) until limit is raised.
        if (input.parentPartnerId && (input.tier === 'DEALER' || input.tier === 'SUB_DEALER')) {
          const ctrlRow = await tx.setting.findUnique({
            where: { tenantId_key: { tenantId: auth.tenantId!, key: partnerControlsSettingKey(input.parentPartnerId) } },
            select: { value: true },
          });
          if (ctrlRow?.value) {
            const parsedCtrl = partnerControlsSchema.safeParse(ctrlRow.value);
            if (parsedCtrl.success) {
              const ctrl = parsedCtrl.data;
              if (input.tier === 'DEALER' && ctrl.limitDealersEnabled && ctrl.maxDealers !== null && ctrl.maxDealers !== undefined) {
                const cur = await tx.partner.count({
                  where: { tenantId: auth.tenantId!, parentPartnerId: input.parentPartnerId, tier: 'DEALER' },
                });
                if (cur >= ctrl.maxDealers) {
                  throw Errors.conflict(
                    'PARTNER_DEALER_LIMIT_REACHED',
                    `This Franchise has reached its Dealer limit (${cur}/${ctrl.maxDealers}). Increase the limit in Permissions & Limits first.`,
                  );
                }
              }
              if (input.tier === 'SUB_DEALER' && ctrl.limitSubDealersEnabled && ctrl.maxSubDealers !== null && ctrl.maxSubDealers !== undefined) {
                const cur = await tx.partner.count({
                  where: { tenantId: auth.tenantId!, parentPartnerId: input.parentPartnerId, tier: 'SUB_DEALER' },
                });
                if (cur >= ctrl.maxSubDealers) {
                  throw Errors.conflict(
                    'PARTNER_SUBDEALER_LIMIT_REACHED',
                    `This Dealer has reached its Sub-Dealer limit (${cur}/${ctrl.maxSubDealers}). Increase the limit in Permissions & Limits first.`,
                  );
                }
              }
            }
          }
        }

        const partner = await tx.partner.create({
          data: {
            tenantId: auth.tenantId!,
            parentPartnerId: input.parentPartnerId ?? null,
            tier: input.tier,
            code: input.code.toUpperCase(),
            name: input.name,
            ...(input.status ? { status: input.status } : {}),
            branchId: auth.branchId ?? input.branchId ?? null,
            membershipId: input.membershipId ?? null,
            contactEmail: input.contactEmail === '' ? null : (input.contactEmail ?? null),
            contactPhone: input.contactPhone ?? null,
            secondaryPhone: input.secondaryPhone ?? null,
            companyName: input.companyName ?? null,
            ownerName: input.ownerName ?? null,
            identityNumber: input.identityNumber ?? null,
            taxNumber: input.taxNumber ?? null,
            city: input.city ?? null,
            address: input.address ?? null,
            notes: input.notes ?? null,
            wallet: {
              create: {
                tenantId: auth.tenantId!,
                currency: walletCurrency,
                ...(input.iouCapMinor !== undefined ? { iouCapMinor: input.iouCapMinor } : {}),
              },
            },
          },
          include: { wallet: true },
        });

        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'partner.created',
          resourceType: 'partner',
          resourceId: partner.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            code: partner.code,
            tier: partner.tier,
            parentPartnerId: partner.parentPartnerId,
            walletId: partner.wallet?.id ?? null,
          },
        });
        return partner;
      });

      return { data: toPartnerDto(created) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('PARTNER_CODE_TAKEN', 'A partner with this code already exists.');
      }
      throw error;
    }
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updatePartnerSchema>) {
    if (input.parentPartnerId !== undefined) {
      throw Errors.forbidden(
        'LINEAGE_IMMUTABLE',
        'Partner lineage cannot be edited directly. Use the admin downline-reassignment tool.',
      );
    }
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(id)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot edit a partner outside your hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        include: { wallet: { select: { id: true, iouCapMinor: true } } },
      });
      if (!before) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      if (input.branchId) {
        if (auth.branchId && input.branchId !== auth.branchId) {
          throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'Cannot assign a partner to another branch.');
        }
        const branch = await tx.branch.findFirst({
          where: { id: input.branchId, tenantId: auth.tenantId! },
          select: { id: true },
        });
        if (!branch) throw Errors.badRequest('BRANCH_NOT_FOUND', 'Branch does not exist in this workspace.');
      }
      if (input.membershipId) {
        const mem = await tx.userMembership.findFirst({
          where: { id: input.membershipId, tenantId: auth.tenantId! },
          select: { id: true, parentMembershipId: true, roleTemplateCode: true },
        });
        if (!mem) throw Errors.badRequest('STAFF_NOT_FOUND', 'Staff account does not exist in this workspace.');
        if (mem.parentMembershipId === null || mem.roleTemplateCode === ROOT_TEMPLATE_CODE) {
          throw Errors.conflict(
            'ISP_OWNER_CANNOT_LINK_AS_PARTNER_STAFF',
            'The ISP Owner cannot be assigned as staff of a partner. Choose a staff member instead.',
          );
        }
      }
      const updated = await tx.partner.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
          ...(input.membershipId !== undefined ? { membershipId: input.membershipId } : {}),
          ...(input.contactEmail !== undefined
            ? { contactEmail: input.contactEmail === '' ? null : input.contactEmail }
            : {}),
          ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
          ...(input.secondaryPhone !== undefined ? { secondaryPhone: input.secondaryPhone } : {}),
          ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
          ...(input.ownerName !== undefined ? { ownerName: input.ownerName } : {}),
          ...(input.identityNumber !== undefined ? { identityNumber: input.identityNumber } : {}),
          ...(input.taxNumber !== undefined ? { taxNumber: input.taxNumber } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      if (input.iouCapMinor !== undefined && before.wallet) {
        await tx.partnerWallet.update({
          where: { id: before.wallet.id },
          data: { iouCapMinor: input.iouCapMinor },
        });
      }
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.updated',
        resourceType: 'partner',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before: {
            name: before.name,
            status: before.status,
            branchId: before.branchId,
            membershipId: before.membershipId,
            contactEmail: before.contactEmail,
            contactPhone: before.contactPhone,
            iouCapMinor: before.wallet?.iouCapMinor.toString() ?? null,
          },
          after: {
            name: updated.name,
            status: updated.status,
            branchId: updated.branchId,
            membershipId: updated.membershipId,
            contactEmail: updated.contactEmail,
            contactPhone: updated.contactPhone,
            ...(input.iouCapMinor !== undefined ? { iouCapMinor: input.iouCapMinor.toString() } : {}),
          },
        },
      });
      return { data: toPartnerDto(updated) };
    });
  }

  /** Admin downline-reassignment tool with whole-chain pricing validation gate (WS-PRO-001). */
  async reassignParent(auth: AuthContext, id: string, input: z.infer<typeof reassignParentSchema>) {
    if (auth.partnerScopeIds) {
      throw Errors.forbidden(
        'LINEAGE_IMMUTABLE',
        'Partner lineage cannot be reassigned by partner logins. Contact an ISP administrator.',
      );
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const allPartners = await tx.partner.findMany({ where: { tenantId: auth.tenantId! } });
      const byId = new Map(allPartners.map((p) => [p.id, p]));
      const target = byId.get(id);
      if (!target) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      if (target.tier === 'FRANCHISE') {
        throw Errors.conflict(
          'FRANCHISE_CANNOT_REASSIGN_PARENT',
          'Franchises belong directly under the ISP and cannot be reassigned. Only Dealers and Sub-Dealers can change parent.',
        );
      }

      const newParent = input.newParentPartnerId ? byId.get(input.newParentPartnerId) ?? null : null;
      if (input.newParentPartnerId && !newParent) {
        throw Errors.badRequest('PARTNER_PARENT_NOT_FOUND', 'New parent partner does not exist in this workspace.');
      }

      const parentMap = new Map(allPartners.map((p) => [p.id, p.parentPartnerId]));
      if (wouldCreatePartnerCycle(parentMap, target.id, input.newParentPartnerId)) {
        throw Errors.conflict('PARTNER_CYCLE_DETECTED', 'Cannot reassign a partner under itself or a descendant.');
      }

      const tierCheck = validatePartnerParentTier(
        newParent ? (newParent.tier as PartnerTier) : null,
        target.tier as PartnerTier,
      );
      if (!tierCheck.ok) {
        throw Errors.conflict('INVALID_PARTNER_TIER', tierCheck.message);
      }

      // Pricing validation gate across every package assigned to target and its new ancestor chain
      const targetAssignments = await tx.resellerPackageAssignment.findMany({
        where: {
          tenantId: auth.tenantId!,
          resellerRef: target.id,
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }],
        },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      });
      const latestByPkg = new Map<string, (typeof targetAssignments)[number]>();
      for (const a of targetAssignments) {
        if (!latestByPkg.has(a.packageId)) latestByPkg.set(a.packageId, a);
      }

      for (const [pkgId, targetAssign] of latestByPkg.entries()) {
        await this.assertChainValidTx(
          tx,
          auth.tenantId!,
          pkgId,
          target.id,
          targetAssign.wholesaleMinor,
          input.newParentPartnerId,
          new Date(),
        );
      }

      const updated = await tx.partner.update({
        where: { id: target.id },
        data: { parentPartnerId: input.newParentPartnerId },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.lineage_reassigned',
        resourceType: 'partner',
        resourceId: target.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          fromParentId: target.parentPartnerId,
          toParentId: input.newParentPartnerId,
          reason: input.reason,
          packagesValidated: latestByPkg.size,
        },
      });
      return { data: toPartnerDto(updated) };
    });
  }

  // --- G2: Wallet Statement Shell (no money postings in Phase 2) ---

  async getWalletStatement(auth: AuthContext, partnerId: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot view a wallet outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId! },
        include: { wallet: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      if (!partner.wallet) throw Errors.notFound('WALLET_NOT_FOUND', 'Partner wallet shell not found.');

      const lines = await tx.walletJournalLine.findMany({
        where: { tenantId: auth.tenantId!, walletId: partner.wallet.id },
        orderBy: [{ createdAt: 'desc' }],
        take: 100,
      });

      return {
        data: {
          wallet: {
            id: partner.wallet.id,
            partnerId: partner.id,
            partnerName: partner.name,
            currency: partner.wallet.currency,
            availableBalanceMinor: partner.wallet.availableBalanceMinor.toString(),
            pendingBalanceMinor: partner.wallet.pendingBalanceMinor.toString(),
            heldBalanceMinor: partner.wallet.heldBalanceMinor.toString(),
            iouBalanceMinor: partner.wallet.iouBalanceMinor.toString(),
            iouCapMinor: partner.wallet.iouCapMinor.toString(),
            loanBalanceMinor: partner.wallet.loanBalanceMinor.toString(),
            phaseNote: 'Live wallet statement backed by journal lines.',
          },
          lines: lines.map((l) => ({
            id: l.id,
            entryGroupId: l.entryGroupId,
            lineType: l.lineType,
            amountMinor: l.amountMinor.toString(),
            currency: l.currency,
            pendingUntil: l.pendingUntil?.toISOString() ?? null,
            releasedAt: l.releasedAt?.toISOString() ?? null,
            description: l.description,
            createdAt: l.createdAt.toISOString(),
          })),
        },
      };
    });
  }

  // --- G3: Package assignment with whole-chain WS-RATE-001 validation ---

  async listAssignments(auth: AuthContext, partnerId: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot view rates outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({ where: { id: partnerId, tenantId: auth.tenantId! } });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const [rows, policySetting] = await Promise.all([
        tx.resellerPackageAssignment.findMany({
          where: { tenantId: auth.tenantId!, resellerRef: partner.id },
          include: { package: { select: { id: true, code: true, name: true } } },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        }),
        tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: 'partner.rate_grandfathering_policy' } },
        }),
      ]);
      return {
        data: {
          grandfatheringPolicy:
            policySetting?.value ?? TENANT_SETTING_DEFAULTS['partner.rate_grandfathering_policy'],
          assignments: rows.map((r) => ({
            id: r.id,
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
        },
      };
    });
  }

  async assignPackage(auth: AuthContext, partnerId: string, input: z.infer<typeof assignPartnerPackageSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({ where: { id: partnerId, tenantId: auth.tenantId! } });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      if (
        input.resellerRetailMinor !== null &&
        input.resellerRetailMinor !== undefined &&
        input.resellerRetailMinor < input.wholesaleMinor
      ) {
        throw Errors.conflict(
          'RETAIL_BELOW_WHOLESALE',
          `Reseller retail (${input.resellerRetailMinor}) cannot be below wholesale (${input.wholesaleMinor}).`,
        );
      }

      const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
      const effectiveTo = input.effectiveTo ? new Date(input.effectiveTo) : null;
      if (effectiveTo && effectiveTo <= effectiveFrom) {
        throw Errors.validation('effectiveTo must be later than effectiveFrom.');
      }

      await this.assertChainValidTx(
        tx,
        auth.tenantId!,
        input.packageId,
        partner.id,
        input.wholesaleMinor,
        partner.parentPartnerId,
        effectiveFrom,
      );

      const currencySetting = input.currency
        ? null
        : await tx.setting.findUnique({
            where: { tenantId_key: { tenantId: auth.tenantId!, key: 'tenant.currency' } },
            select: { value: true },
          });
      const assignCurrency =
        input.currency ??
        (typeof currencySetting?.value === 'string' && /^[A-Z]{3}$/i.test(currencySetting.value)
          ? currencySetting.value.toUpperCase()
          : 'USD');

      const created = await tx.resellerPackageAssignment.create({
        data: {
          tenantId: auth.tenantId!,
          resellerRef: partner.id,
          packageId: input.packageId,
          wholesaleMinor: input.wholesaleMinor,
          resellerRetailMinor: input.resellerRetailMinor ?? null,
          currency: assignCurrency,
          effectiveFrom,
          effectiveTo,
          reason: input.reason ?? null,
          createdByUserId: auth.userId,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.package_assigned',
        resourceType: 'reseller_package_assignment',
        resourceId: created.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          partnerId: partner.id,
          tier: partner.tier,
          packageId: input.packageId,
          wholesaleMinor: created.wholesaleMinor.toString(),
          resellerRetailMinor: created.resellerRetailMinor?.toString() ?? null,
        },
      });
      return {
        data: {
          id: created.id,
          partnerId: partner.id,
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

  async updateAssignment(
    auth: AuthContext,
    partnerId: string,
    assignmentId: string,
    input: z.infer<typeof updatePartnerAssignmentSchema>,
  ) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot edit rates outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({ where: { id: partnerId, tenantId: auth.tenantId! } });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const existing = await tx.resellerPackageAssignment.findFirst({
        where: { id: assignmentId, tenantId: auth.tenantId!, resellerRef: partner.id },
      });
      if (!existing) throw Errors.notFound('ASSIGNMENT_NOT_FOUND', 'Package rate assignment not found.');

      const nextWholesale = input.wholesaleMinor ?? existing.wholesaleMinor;
      const nextRetail =
        input.resellerRetailMinor !== undefined ? input.resellerRetailMinor : existing.resellerRetailMinor;

      if (nextRetail !== null && nextRetail < nextWholesale) {
        throw Errors.conflict(
          'RETAIL_BELOW_WHOLESALE',
          'Selling price cannot be lower than the cost price.',
        );
      }

      const nextEffectiveTo =
        input.effectiveTo !== undefined
          ? input.effectiveTo
            ? new Date(input.effectiveTo)
            : null
          : existing.effectiveTo;

      if (nextEffectiveTo && nextEffectiveTo <= existing.effectiveFrom) {
        throw Errors.validation('End date must be after the start date.');
      }

      if (input.wholesaleMinor !== undefined) {
        await this.assertChainValidTx(
          tx,
          auth.tenantId!,
          existing.packageId,
          partner.id,
          nextWholesale,
          partner.parentPartnerId,
          existing.effectiveFrom,
        );
      }

      const updated = await tx.resellerPackageAssignment.update({
        where: { id: existing.id },
        data: {
          ...(input.wholesaleMinor !== undefined ? { wholesaleMinor: input.wholesaleMinor } : {}),
          ...(input.resellerRetailMinor !== undefined ? { resellerRetailMinor: input.resellerRetailMinor } : {}),
          ...(input.effectiveTo !== undefined ? { effectiveTo: nextEffectiveTo } : {}),
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
        },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.package_assignment_updated',
        resourceType: 'reseller_package_assignment',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          partnerId: partner.id,
          packageId: existing.packageId,
          wholesaleMinor: updated.wholesaleMinor.toString(),
          resellerRetailMinor: updated.resellerRetailMinor?.toString() ?? null,
          effectiveTo: updated.effectiveTo?.toISOString() ?? null,
        },
      });

      return {
        data: {
          id: updated.id,
          packageId: updated.packageId,
          wholesaleMinor: updated.wholesaleMinor.toString(),
          resellerRetailMinor: updated.resellerRetailMinor?.toString() ?? null,
          currency: updated.currency,
          effectiveFrom: updated.effectiveFrom.toISOString(),
          effectiveTo: updated.effectiveTo?.toISOString() ?? null,
          reason: updated.reason,
        },
      };
    });
  }

  async removeAssignment(auth: AuthContext, partnerId: string, assignmentId: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot remove rates outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({ where: { id: partnerId, tenantId: auth.tenantId! } });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const existing = await tx.resellerPackageAssignment.findFirst({
        where: { id: assignmentId, tenantId: auth.tenantId!, resellerRef: partner.id },
        include: { package: { select: { name: true, code: true } } },
      });
      if (!existing) throw Errors.notFound('ASSIGNMENT_NOT_FOUND', 'Package rate assignment not found.');

      await tx.resellerPackageAssignment.delete({ where: { id: existing.id } });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.package_assignment_deleted',
        resourceType: 'reseller_package_assignment',
        resourceId: existing.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          partnerId: partner.id,
          packageId: existing.packageId,
          packageName: existing.package.name,
          wholesaleMinor: existing.wholesaleMinor.toString(),
        },
      });

      return { data: { deleted: true, id: existing.id } };
    });
  }

  private async assertChainValidTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    packageId: string,
    targetPartnerId: string,
    targetWholesaleMinor: bigint,
    overrideParentId: string | null,
    asOf: Date,
  ) {
    const pkg = await tx.package.findFirst({
      where: { id: packageId, tenantId },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
    if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');
    const activeVersion = pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0];
    const baseCostMinor = activeVersion?.baseCostMinor ?? 0n;

    const allPartners = await tx.partner.findMany({ where: { tenantId } });
    const byId = new Map(allPartners.map((p) => [p.id, p]));
    const target = byId.get(targetPartnerId);
    if (!target) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

    const activeAssignments = await tx.resellerPackageAssignment.findMany({
      where: {
        tenantId,
        packageId,
        effectiveFrom: { lte: asOf },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: asOf } }],
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const rateByPartner = new Map<string, bigint>();
    for (const a of activeAssignments) {
      if (!rateByPartner.has(a.resellerRef)) rateByPartner.set(a.resellerRef, a.wholesaleMinor);
    }

    // Require direct parent to have this package assigned first (strict cascade).
    if (overrideParentId) {
      const parentPartner = byId.get(overrideParentId);
      if (parentPartner && !rateByPartner.has(parentPartner.id)) {
        throw Errors.conflict(
          'PARENT_PACKAGE_NOT_ASSIGNED',
          `Assign this package to "${parentPartner.name}" first before assigning it to "${target.name}".`,
        );
      }
    }

    // Build root -> ... -> parent -> target chain
    const ancestors: RateChainLink[] = [];
    let cursorId: string | null = overrideParentId;
    const seen = new Set<string>();
    while (cursorId && !seen.has(cursorId)) {
      seen.add(cursorId);
      const anc = byId.get(cursorId);
      if (!anc) break;
      const ancRate = rateByPartner.get(anc.id);
      if (ancRate !== undefined) {
        ancestors.unshift({
          partnerId: anc.id,
          partnerName: anc.name,
          tier: anc.tier as PartnerTier,
          wholesaleMinor: ancRate,
        });
      }
      cursorId = anc.parentPartnerId;
    }

    const chain: RateChainLink[] = [
      ...ancestors,
      {
        partnerId: target.id,
        partnerName: target.name,
        tier: target.tier as PartnerTier,
        wholesaleMinor: targetWholesaleMinor,
      },
    ];

    // Check direct children that already have an active assignment for this package
    const directChildren: RateChainLink[] = allPartners
      .filter((p) => p.parentPartnerId === target.id && rateByPartner.has(p.id))
      .map((c) => ({
        partnerId: c.id,
        partnerName: c.name,
        tier: c.tier as PartnerTier,
        wholesaleMinor: rateByPartner.get(c.id)!,
      }));

    const check = validateWholeRateChain(baseCostMinor, chain, directChildren);
    if (!check.ok) {
      throw Errors.conflict('RATE_CHAIN_VIOLATION', check.message);
    }
  }

  /**
   * Permanently deletes a partner ONLY if it is empty (no downline partners,
   * no assigned customers, zero wallet balance, no wallet/ledger history, and no rate assignments).
   * Otherwise returns a plain-language conflict asking the user to pause or mark inactive instead.
   */
  async remove(auth: AuthContext, id: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(id)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot delete a partner outside your hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        include: { wallet: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

      const [childCount, subscriberCount, assignmentCount, journalCount, walletLineCount] = await Promise.all([
        tx.partner.count({ where: { tenantId: auth.tenantId!, parentPartnerId: id } }),
        tx.subscriber.count({ where: { tenantId: auth.tenantId!, partnerRef: id } }),
        tx.resellerPackageAssignment.count({ where: { tenantId: auth.tenantId!, resellerRef: id } }),
        tx.journalLine.count({ where: { tenantId: auth.tenantId!, partnerId: id } }),
        partner.wallet
          ? tx.walletJournalLine.count({ where: { tenantId: auth.tenantId!, walletId: partner.wallet.id } })
          : Promise.resolve(0),
      ]);

      const reasons: string[] = [];
      if (childCount > 0) reasons.push(`${childCount} partner(s) under them`);
      if (subscriberCount > 0) reasons.push(`${subscriberCount} customer(s) assigned`);
      if (partner.wallet) {
        const hasMoney =
          partner.wallet.availableBalanceMinor !== 0n ||
          partner.wallet.pendingBalanceMinor !== 0n ||
          partner.wallet.heldBalanceMinor !== 0n ||
          partner.wallet.iouBalanceMinor !== 0n ||
          partner.wallet.loanBalanceMinor !== 0n;
        if (hasMoney) reasons.push('money still in their wallet');
      }
      if (walletLineCount > 0 || journalCount > 0) reasons.push('past wallet or accounting history');
      if (assignmentCount > 0) reasons.push(`${assignmentCount} package rate(s) assigned`);

      if (reasons.length > 0) {
        throw Errors.conflict(
          'PARTNER_HAS_HISTORY',
          `Cannot delete "${partner.name}" because they have ${reasons.join(', ')}. Pause or mark them Inactive instead so your records stay safe.`,
        );
      }

      if (partner.wallet) {
        await tx.partnerWallet.delete({ where: { id: partner.wallet.id } });
      }
      await tx.partner.delete({ where: { id: partner.id } });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'partner.deleted',
        resourceType: 'partner',
        resourceId: partner.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { code: partner.code, name: partner.name, tier: partner.tier },
      });

      return { data: { deleted: true, id: partner.id } };
    });
  }

  // --- Per-tier unique Partner <-> Area assignments ---

  async getAreas(auth: AuthContext, partnerId: string) {
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerId)) {
      throw Errors.forbidden('PARTNER_SCOPE_EXCEEDED', 'You cannot view areas outside your partner hierarchy.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { id: partnerId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true, name: true, tier: true, branchId: true },
      });
      if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');
      const rows = await tx.partnerArea.findMany({
        where: { tenantId: auth.tenantId!, partnerId: partner.id },
        include: {
          area: { select: { id: true, name: true, code: true, areaType: true, branchId: true, status: true } },
        },
        orderBy: { createdAt: 'asc' },
      });
      return {
        data: {
          partnerId: partner.id,
          tier: partner.tier,
          areaIds: rows.map((r) => r.areaId),
          areas: rows.map((r) => r.area),
        },
      };
    });
  }

  async setAreas(auth: AuthContext, partnerId: string, input: z.infer<typeof setPartnerAreasSchema>) {
    if (auth.partnerScopeIds) {
      throw Errors.forbidden(
        'AREA_ASSIGNMENT_RESTRICTED',
        'Only ISP or branch staff can change partner area assignments.',
      );
    }
    const uniqueIds = Array.from(new Set(input.areaIds));
    try {
      return await this.db.withTenant(auth.tenantId!, async (tx) => {
        const partner = await tx.partner.findFirst({
          where: { id: partnerId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
          select: { id: true, name: true, tier: true, branchId: true, parentPartnerId: true },
        });
        if (!partner) throw Errors.notFound('PARTNER_NOT_FOUND', 'Partner not found.');

        if (uniqueIds.length > 0) {
          const areas = await tx.area.findMany({
            where: { tenantId: auth.tenantId!, id: { in: uniqueIds } },
            select: { id: true, name: true, branchId: true },
          });
          if (areas.length !== uniqueIds.length) {
            throw Errors.badRequest('AREA_NOT_FOUND', 'One or more selected areas do not exist.');
          }
          // Enforce same branch when partner is assigned to a branch
          if (partner.branchId) {
            const wrongBranch = areas.find((a) => a.branchId && a.branchId !== partner.branchId);
            if (wrongBranch) {
              throw Errors.conflict(
                'AREA_BRANCH_MISMATCH',
                `Area "${wrongBranch.name}" belongs to a different branch than "${partner.name}".`,
              );
            }
          }
          // Enforce same-chain rule when parent already has assigned areas
          if (partner.parentPartnerId) {
            const parentLinks = await tx.partnerArea.findMany({
              where: { tenantId: auth.tenantId!, partnerId: partner.parentPartnerId },
              select: { areaId: true },
            });
            if (parentLinks.length > 0) {
              const parentSet = new Set(parentLinks.map((l) => l.areaId));
              const outside = areas.find((a) => !parentSet.has(a.id));
              if (outside) {
                throw Errors.conflict(
                  'AREA_OUTSIDE_PARENT_SCOPE',
                  `Area "${outside.name}" is not assigned to this partner's parent. Assign it to the parent first.`,
                );
              }
            }
          }
          // Check same-tier exclusivity with a clear plain-language error
          const taken = await tx.partnerArea.findFirst({
            where: {
              tenantId: auth.tenantId!,
              areaId: { in: uniqueIds },
              partnerTier: partner.tier,
              partnerId: { not: partner.id },
            },
            include: {
              area: { select: { name: true } },
              partner: { select: { name: true } },
            },
          });
          if (taken) {
            const tierLabel =
              partner.tier === 'FRANCHISE' ? 'Franchise' : partner.tier === 'DEALER' ? 'Dealer' : 'Sub-Dealer';
            throw Errors.conflict(
              'AREA_ALREADY_ASSIGNED_AT_TIER',
              `Area "${taken.area.name}" is already assigned to ${tierLabel} "${taken.partner.name}". Each area can only have one partner at the same level.`,
            );
          }
        }

        await tx.partnerArea.deleteMany({
          where: { tenantId: auth.tenantId!, partnerId: partner.id },
        });
        if (uniqueIds.length > 0) {
          await tx.partnerArea.createMany({
            data: uniqueIds.map((areaId) => ({
              tenantId: auth.tenantId!,
              partnerId: partner.id,
              areaId,
              partnerTier: partner.tier,
            })),
          });
        }

        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: partner.branchId ?? auth.branchId ?? null,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'partner.areas_updated',
          resourceType: 'partner',
          resourceId: partner.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { partnerId: partner.id, tier: partner.tier, areaCount: uniqueIds.length, areaIds: uniqueIds },
        });

        return { data: { partnerId: partner.id, tier: partner.tier, areaIds: uniqueIds } };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict(
          'AREA_ALREADY_ASSIGNED_AT_TIER',
          'One of the selected areas is already assigned to another partner at the same level.',
        );
      }
      throw error;
    }
  }
}
