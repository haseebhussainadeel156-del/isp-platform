import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import type { Prisma } from '@isp/database';
import { isValidTimeOfDay, validateTaxFeeRules, type TaxFeeRule } from '@isp/domain';
import { enqueueEvent } from '@isp/queue';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';

export const taxFeeRuleSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['TAX', 'FEE']),
  mode: z.enum(['FLAT', 'PERCENT', 'FORMULA']),
  amountMinor: z.number().int().min(0).optional(),
  rateBps: z.number().int().min(0).max(10000).optional(),
  formula: z.string().trim().min(1).max(256).optional(),
  taxable: z.boolean().optional(),
  order: z.number().int().min(0).max(1000).default(0),
});

export const packageVersionInputSchema = z.object({
  applyMode: z
    .enum(['NEW_PURCHASES_ONLY', 'NEXT_RENEWAL', 'IMMEDIATE_POLICY', 'CONTROLLED_MIGRATION'])
    .default('NEW_PURCHASES_ONLY'),
  billingCycleType: z.enum(['FIXED_DAYS', 'CALENDAR_MONTH', 'FIXED_DATE_EXPIRY']).default('CALENDAR_MONTH'),
  billingCycleDays: z.number().int().min(1).max(365).nullable().optional(),
  fixedExpiryDay: z.number().int().min(1).max(31).nullable().optional(),
  fixedExpiryMonth: z.number().int().min(1).max(12).nullable().optional(),
  renewalLimit: z.number().int().min(1).max(1000).nullable().optional(),
  trialEligible: z.boolean().default(false),
  graceDays: z.number().int().min(0).max(90).default(0),
  invoiceDescription: z.string().trim().max(500).nullable().optional(),
  defaultBillingType: z.enum(['PREPAID', 'POSTPAID']).default('PREPAID'),
  autoRenewDefault: z.boolean().default(false),
  autoPaymentDefault: z.boolean().default(false),
  pool: z.string().trim().max(80).nullable().optional(),
  expirePool: z.string().trim().max(80).nullable().optional(),
  allowSelfActivation: z.boolean().default(false),
  applyToResellers: z.boolean().default(false),
  durationValue: z.number().int().min(1).max(3650).default(1),
  durationUnit: z.enum(['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR']).default('MONTH'),
  fixedExpiryEnabled: z.boolean().default(false),
  fixedExpiryAccountingEnabled: z.boolean().default(false),
  fixedExpiryAccounting: z.enum(['DAILY', 'HOURLY']).nullable().optional(),
  fixedExpiryTimeEnabled: z.boolean().default(false),
  fixedExpiryTime: z
    .string()
    .trim()
    .refine(isValidTimeOfDay, 'Use 24-hour HH:MM:SS format (e.g. 12:00:00).')
    .nullable()
    .optional(),
  addRemainingDays: z.boolean().default(false),
  downloadKbps: z.number().int().min(64).max(100_000_000),
  uploadKbps: z.number().int().min(64).max(100_000_000),
  burstDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstThresholdDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstThresholdUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstTimeSeconds: z.number().int().min(1).max(3600).nullable().optional(),
  priority: z.number().int().min(1).max(8).default(8),
  bandwidthAllocationEnabled: z.boolean().default(false),
  addRemainingVolumes: z.boolean().default(false),
  dataQuotaEnabled: z.boolean().default(false),
  dataQuotaMb: z.coerce.bigint().min(0n).nullable().optional(),
  dataQuotaExceedAction: z.enum(['THROTTLE', 'DISCONNECT', 'REDIRECT', 'NOTIFY_ONLY']).default('DISCONNECT'),
  fupDataEnabled: z.boolean().default(false),
  fupDataQuotaMb: z.coerce.bigint().min(0n).nullable().optional(),
  fupDataDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  fupDataUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  addRemainingSession: z.boolean().default(false),
  sessionQuotaEnabled: z.boolean().default(false),
  sessionTimeQuotaMinutes: z.number().int().min(0).max(10_000_000).nullable().optional(),
  sessionQuotaExceedAction: z.enum(['THROTTLE', 'DISCONNECT', 'REDIRECT', 'NOTIFY_ONLY']).default('DISCONNECT'),
  sessionFupEnabled: z.boolean().default(false),
  sessionFupDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  sessionFupUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  quotaExhaustionBehavior: z.enum(['THROTTLE', 'DISCONNECT', 'REDIRECT', 'NOTIFY_ONLY']).default('THROTTLE'),
  expiredBehavior: z.enum(['RESTRICT', 'DISCONNECT', 'REDIRECT']).default('RESTRICT'),
  radiusPolicyVersionId: z.string().uuid().nullable().optional(),
  fupRadiusPolicyVersionId: z.string().uuid().nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/, 'Use a 3-letter uppercase ISO currency code.').default('USD'),
  standardRetailMinor: z.coerce.bigint().min(0n),
  baseCostMinor: z.coerce.bigint().min(0n).default(0n),
  installationFeeMinor: z.coerce.bigint().min(0n).default(0n),
  depositMinor: z.coerce.bigint().min(0n).default(0n),
  renewalChargeMinor: z.coerce.bigint().min(0n).nullable().optional(),
  taxFeeRules: z.array(taxFeeRuleSchema).max(30).default([]),
  eligibleBranchIds: z.array(z.string().uuid()).max(200).default([]),
  eligibleAreaIds: z.array(z.string().uuid()).max(500).default([]),
  changeNotes: z.string().trim().max(400).nullable().optional(),
});

export const createPackageSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,32}$/, 'Use 2-32 letters, digits, hyphen, or underscore.'),
  description: z.string().trim().max(500).nullable().optional(),
  serviceType: z.enum(['PPPOE', 'HOTSPOT', 'STATIC_IP', 'DHCP', 'FTTH', 'OTHER']).default('PPPOE'),
  visibility: z.enum(['PUBLIC', 'INTERNAL', 'PARTNER_ONLY']).default('PUBLIC'),
  enabled: z.boolean().default(true),
  version: packageVersionInputSchema,
});

export const updatePackageSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    serviceType: z.enum(['PPPOE', 'HOTSPOT', 'STATIC_IP', 'DHCP', 'FTTH', 'OTHER']).optional(),
    visibility: z.enum(['PUBLIC', 'INTERNAL', 'PARTNER_ONLY']).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const createPackageVersionSchema = packageVersionInputSchema.partial();
export const updatePackageVersionSchema = packageVersionInputSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  'Provide at least one field to update.',
);

type PackageVersionRow = {
  id: string;
  packageId: string;
  versionNumber: number;
  state: string;
  applyMode: string;
  billingCycleType: string;
  billingCycleDays: number | null;
  fixedExpiryDay: number | null;
  fixedExpiryMonth: number | null;
  renewalLimit: number | null;
  trialEligible: boolean;
  graceDays: number;
  invoiceDescription: string | null;
  defaultBillingType: string;
  autoRenewDefault: boolean;
  autoPaymentDefault: boolean;
  pool: string | null;
  expirePool: string | null;
  allowSelfActivation: boolean;
  applyToResellers: boolean;
  durationValue: number;
  durationUnit: string;
  fixedExpiryEnabled: boolean;
  fixedExpiryAccountingEnabled: boolean;
  fixedExpiryAccounting: string | null;
  fixedExpiryTimeEnabled: boolean;
  fixedExpiryTime: string | null;
  addRemainingDays: boolean;
  downloadKbps: number;
  uploadKbps: number;
  burstDownloadKbps: number | null;
  burstUploadKbps: number | null;
  burstThresholdDownloadKbps: number | null;
  burstThresholdUploadKbps: number | null;
  burstTimeSeconds: number | null;
  priority: number;
  bandwidthAllocationEnabled: boolean;
  addRemainingVolumes: boolean;
  dataQuotaEnabled: boolean;
  dataQuotaMb: bigint | null;
  dataQuotaExceedAction: string;
  fupDataEnabled: boolean;
  fupDataQuotaMb: bigint | null;
  fupDataDownloadKbps: number | null;
  fupDataUploadKbps: number | null;
  addRemainingSession: boolean;
  sessionQuotaEnabled: boolean;
  sessionTimeQuotaMinutes: number | null;
  sessionQuotaExceedAction: string;
  sessionFupEnabled: boolean;
  sessionFupDownloadKbps: number | null;
  sessionFupUploadKbps: number | null;
  quotaExhaustionBehavior: string;
  expiredBehavior: string;
  radiusPolicyVersionId: string | null;
  fupRadiusPolicyVersionId: string | null;
  currency: string;
  standardRetailMinor: bigint;
  baseCostMinor: bigint;
  installationFeeMinor: bigint;
  depositMinor: bigint;
  renewalChargeMinor: bigint | null;
  taxFeeRules: unknown;
  eligibleBranchIds: string[];
  eligibleAreaIds: string[];
  snapshot: unknown;
  changeNotes: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function serializeVersion(v: PackageVersionRow) {
  return {
    id: v.id,
    packageId: v.packageId,
    versionNumber: v.versionNumber,
    state: v.state,
    applyMode: v.applyMode,
    billingCycleType: v.billingCycleType,
    billingCycleDays: v.billingCycleDays,
    fixedExpiryDay: v.fixedExpiryDay,
    fixedExpiryMonth: v.fixedExpiryMonth,
    renewalLimit: v.renewalLimit,
    trialEligible: v.trialEligible,
    graceDays: v.graceDays,
    invoiceDescription: v.invoiceDescription,
    defaultBillingType: v.defaultBillingType,
    autoRenewDefault: v.autoRenewDefault,
    autoPaymentDefault: v.autoPaymentDefault,
    pool: v.pool,
    expirePool: v.expirePool,
    allowSelfActivation: v.allowSelfActivation,
    applyToResellers: v.applyToResellers,
    durationValue: v.durationValue,
    durationUnit: v.durationUnit,
    fixedExpiryEnabled: v.fixedExpiryEnabled,
    fixedExpiryAccountingEnabled: v.fixedExpiryAccountingEnabled,
    fixedExpiryAccounting: v.fixedExpiryAccounting,
    fixedExpiryTimeEnabled: v.fixedExpiryTimeEnabled,
    fixedExpiryTime: v.fixedExpiryTime,
    addRemainingDays: v.addRemainingDays,
    downloadKbps: v.downloadKbps,
    uploadKbps: v.uploadKbps,
    burstDownloadKbps: v.burstDownloadKbps,
    burstUploadKbps: v.burstUploadKbps,
    burstThresholdDownloadKbps: v.burstThresholdDownloadKbps,
    burstThresholdUploadKbps: v.burstThresholdUploadKbps,
    burstTimeSeconds: v.burstTimeSeconds,
    priority: v.priority,
    bandwidthAllocationEnabled: v.bandwidthAllocationEnabled,
    addRemainingVolumes: v.addRemainingVolumes,
    dataQuotaEnabled: v.dataQuotaEnabled,
    dataQuotaMb: v.dataQuotaMb !== null ? v.dataQuotaMb.toString() : null,
    dataQuotaExceedAction: v.dataQuotaExceedAction,
    fupDataEnabled: v.fupDataEnabled,
    fupDataQuotaMb: v.fupDataQuotaMb !== null ? v.fupDataQuotaMb.toString() : null,
    fupDataDownloadKbps: v.fupDataDownloadKbps,
    fupDataUploadKbps: v.fupDataUploadKbps,
    addRemainingSession: v.addRemainingSession,
    sessionQuotaEnabled: v.sessionQuotaEnabled,
    sessionTimeQuotaMinutes: v.sessionTimeQuotaMinutes,
    sessionQuotaExceedAction: v.sessionQuotaExceedAction,
    sessionFupEnabled: v.sessionFupEnabled,
    sessionFupDownloadKbps: v.sessionFupDownloadKbps,
    sessionFupUploadKbps: v.sessionFupUploadKbps,
    quotaExhaustionBehavior: v.quotaExhaustionBehavior,
    expiredBehavior: v.expiredBehavior,
    radiusPolicyVersionId: v.radiusPolicyVersionId,
    fupRadiusPolicyVersionId: v.fupRadiusPolicyVersionId,
    currency: v.currency,
    standardRetailMinor: v.standardRetailMinor.toString(),
    baseCostMinor: v.baseCostMinor.toString(),
    installationFeeMinor: v.installationFeeMinor.toString(),
    depositMinor: v.depositMinor.toString(),
    renewalChargeMinor: v.renewalChargeMinor !== null ? v.renewalChargeMinor.toString() : null,
    taxFeeRules: v.taxFeeRules,
    eligibleBranchIds: v.eligibleBranchIds,
    eligibleAreaIds: v.eligibleAreaIds,
    snapshot: v.snapshot,
    changeNotes: v.changeNotes,
    publishedAt: v.publishedAt?.toISOString() ?? null,
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  };
}

function validateBillingCycle(v: {
  billingCycleType: string;
  billingCycleDays?: number | null;
  fixedExpiryDay?: number | null;
  fixedExpiryMonth?: number | null;
}) {
  if (v.billingCycleType === 'FIXED_DAYS' && (!v.billingCycleDays || v.billingCycleDays < 1 || v.billingCycleDays > 365)) {
    throw Errors.validation('FIXED_DAYS billing cycle requires billingCycleDays between 1 and 365.');
  }
  if (v.billingCycleType === 'FIXED_DATE_EXPIRY') {
    if (!v.fixedExpiryDay || v.fixedExpiryDay < 1 || v.fixedExpiryDay > 31) {
      throw Errors.validation('FIXED_DATE_EXPIRY billing cycle requires fixedExpiryDay between 1 and 31.');
    }
    if (v.fixedExpiryMonth !== null && v.fixedExpiryMonth !== undefined) {
      const maxDays = new Date(Date.UTC(2024, v.fixedExpiryMonth, 0)).getUTCDate();
      if (v.fixedExpiryMonth < 1 || v.fixedExpiryMonth > 12 || v.fixedExpiryDay > maxDays) {
        throw Errors.validation(`Day ${v.fixedExpiryDay} is not valid for month ${v.fixedExpiryMonth}.`);
      }
    }
  }
}

@Injectable()
export class PackagesService {
  constructor(private readonly db: DatabaseService) { }

  private async validateReferences(
    tx: Prisma.TransactionClient,
    tenantId: string,
    input: {
      radiusPolicyVersionId?: string | null;
      fupRadiusPolicyVersionId?: string | null;
      eligibleBranchIds?: string[];
      eligibleAreaIds?: string[];
      taxFeeRules?: TaxFeeRule[];
    },
  ) {
    if (input.taxFeeRules && input.taxFeeRules.length > 0) {
      const formulaCheck = validateTaxFeeRules(input.taxFeeRules);
      if (!formulaCheck.ok) {
        throw Errors.validation(formulaCheck.error);
      }
    }
    if (input.radiusPolicyVersionId) {
      const pv = await tx.radiusPolicyVersion.findFirst({
        where: { id: input.radiusPolicyVersionId, tenantId, state: 'PUBLISHED' },
        select: { id: true },
      });
      if (!pv) {
        throw Errors.badRequest('POLICY_VERSION_NOT_FOUND', 'Referenced RADIUS policy version does not exist or is not published.');
      }
    }
    if (input.fupRadiusPolicyVersionId) {
      const fpv = await tx.radiusPolicyVersion.findFirst({
        where: { id: input.fupRadiusPolicyVersionId, tenantId, state: 'PUBLISHED' },
        select: { id: true },
      });
      if (!fpv) {
        throw Errors.badRequest('FUP_POLICY_VERSION_NOT_FOUND', 'Referenced FUP RADIUS policy version does not exist or is not published.');
      }
    }
    if (input.eligibleBranchIds && input.eligibleBranchIds.length > 0) {
      const unique = Array.from(new Set(input.eligibleBranchIds));
      const count = await tx.branch.count({ where: { tenantId, id: { in: unique } } });
      if (count !== unique.length) {
        throw Errors.badRequest('BRANCH_NOT_FOUND', 'One or more eligible branches do not exist in this workspace.');
      }
    }
    if (input.eligibleAreaIds && input.eligibleAreaIds.length > 0) {
      const unique = Array.from(new Set(input.eligibleAreaIds));
      const count = await tx.area.count({ where: { tenantId, id: { in: unique } } });
      if (count !== unique.length) {
        throw Errors.badRequest('AREA_NOT_FOUND', 'One or more eligible areas do not exist in this workspace.');
      }
    }
  }

  async list(auth: AuthContext, includeArchived = false) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.package.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(includeArchived ? {} : { archivedAt: null }),
        },
        include: { versions: { orderBy: { versionNumber: 'desc' }, take: 5 } },
        orderBy: [{ createdAt: 'desc' }],
      });
      return {
        data: rows.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          description: p.description,
          serviceType: p.serviceType,
          visibility: p.visibility,
          enabled: p.enabled,
          archivedAt: p.archivedAt?.toISOString() ?? null,
          latestVersionNumber: p.latestVersionNumber,
          publishedVersionId: p.publishedVersionId,
          versions: p.versions.map(serializeVersion),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        })),
      };
    });
  }

  async getOne(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const pkg = await tx.package.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');
      return {
        data: {
          id: pkg.id,
          code: pkg.code,
          name: pkg.name,
          description: pkg.description,
          serviceType: pkg.serviceType,
          visibility: pkg.visibility,
          enabled: pkg.enabled,
          archivedAt: pkg.archivedAt?.toISOString() ?? null,
          latestVersionNumber: pkg.latestVersionNumber,
          publishedVersionId: pkg.publishedVersionId,
          versions: pkg.versions.map(serializeVersion),
          createdAt: pkg.createdAt.toISOString(),
          updatedAt: pkg.updatedAt.toISOString(),
        },
      };
    });
  }

  async getVersion(auth: AuthContext, packageId: string, versionId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const version = await tx.packageVersion.findFirst({
        where: { id: versionId, packageId, tenantId: auth.tenantId! },
      });
      if (!version) throw Errors.notFound('PACKAGE_VERSION_NOT_FOUND', 'Package version not found.');
      return { data: serializeVersion(version) };
    });
  }

  async create(auth: AuthContext, input: z.infer<typeof createPackageSchema>) {
    validateBillingCycle(input.version);
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        await this.validateReferences(tx, auth.tenantId!, {
          radiusPolicyVersionId: input.version.radiusPolicyVersionId,
          fupRadiusPolicyVersionId: input.version.fupRadiusPolicyVersionId,
          eligibleBranchIds: input.version.eligibleBranchIds,
          eligibleAreaIds: input.version.eligibleAreaIds,
          taxFeeRules: input.version.taxFeeRules,
        });

        const pkg = await tx.package.create({
          data: {
            tenantId: auth.tenantId!,
            code: input.code.toUpperCase(),
            name: input.name,
            description: input.description ?? null,
            serviceType: input.serviceType,
            visibility: input.visibility,
            enabled: input.enabled,
            latestVersionNumber: 1,
            versions: {
              create: {
                tenantId: auth.tenantId!,
                versionNumber: 1,
                state: 'DRAFT',
                applyMode: input.version.applyMode,
                billingCycleType: input.version.billingCycleType,
                billingCycleDays: input.version.billingCycleDays ?? null,
                fixedExpiryDay: input.version.fixedExpiryDay ?? null,
                fixedExpiryMonth: input.version.fixedExpiryMonth ?? null,
                renewalLimit: input.version.renewalLimit ?? null,
                trialEligible: input.version.trialEligible,
                graceDays: input.version.graceDays,
                invoiceDescription: input.version.invoiceDescription ?? null,
                defaultBillingType: input.version.defaultBillingType,
                autoRenewDefault: input.version.autoRenewDefault,
                autoPaymentDefault: input.version.autoPaymentDefault,
                pool: input.version.pool ?? null,
                expirePool: input.version.expirePool ?? null,
                allowSelfActivation: input.version.allowSelfActivation,
                applyToResellers: input.version.applyToResellers,
                durationValue: input.version.durationValue,
                durationUnit: input.version.durationUnit,
                fixedExpiryEnabled: input.version.fixedExpiryEnabled,
                fixedExpiryAccountingEnabled: input.version.fixedExpiryAccountingEnabled,
                fixedExpiryAccounting: input.version.fixedExpiryAccounting ?? null,
                fixedExpiryTimeEnabled: input.version.fixedExpiryTimeEnabled,
                fixedExpiryTime: input.version.fixedExpiryTime ?? null,
                addRemainingDays: input.version.addRemainingDays,
                downloadKbps: input.version.downloadKbps,
                uploadKbps: input.version.uploadKbps,
                burstDownloadKbps: input.version.burstDownloadKbps ?? null,
                burstUploadKbps: input.version.burstUploadKbps ?? null,
                burstThresholdDownloadKbps: input.version.burstThresholdDownloadKbps ?? null,
                burstThresholdUploadKbps: input.version.burstThresholdUploadKbps ?? null,
                burstTimeSeconds: input.version.burstTimeSeconds ?? null,
                priority: input.version.priority,
                bandwidthAllocationEnabled: input.version.bandwidthAllocationEnabled,
                addRemainingVolumes: input.version.addRemainingVolumes,
                dataQuotaEnabled: input.version.dataQuotaEnabled,
                dataQuotaMb: input.version.dataQuotaMb ?? null,
                dataQuotaExceedAction: input.version.dataQuotaExceedAction,
                fupDataEnabled: input.version.fupDataEnabled,
                fupDataQuotaMb: input.version.fupDataQuotaMb ?? null,
                fupDataDownloadKbps: input.version.fupDataDownloadKbps ?? null,
                fupDataUploadKbps: input.version.fupDataUploadKbps ?? null,
                addRemainingSession: input.version.addRemainingSession,
                sessionQuotaEnabled: input.version.sessionQuotaEnabled,
                sessionTimeQuotaMinutes: input.version.sessionTimeQuotaMinutes ?? null,
                sessionQuotaExceedAction: input.version.sessionQuotaExceedAction,
                sessionFupEnabled: input.version.sessionFupEnabled,
                sessionFupDownloadKbps: input.version.sessionFupDownloadKbps ?? null,
                sessionFupUploadKbps: input.version.sessionFupUploadKbps ?? null,
                quotaExhaustionBehavior: input.version.quotaExhaustionBehavior,
                expiredBehavior: input.version.expiredBehavior,
                radiusPolicyVersionId: input.version.radiusPolicyVersionId ?? null,
                fupRadiusPolicyVersionId: input.version.fupRadiusPolicyVersionId ?? null,
                currency: input.version.currency,
                standardRetailMinor: input.version.standardRetailMinor,
                baseCostMinor: input.version.baseCostMinor,
                installationFeeMinor: input.version.installationFeeMinor,
                depositMinor: input.version.depositMinor,
                renewalChargeMinor: input.version.renewalChargeMinor ?? null,
                taxFeeRules: input.version.taxFeeRules as unknown as Prisma.InputJsonValue,
                eligibleBranchIds: Array.from(new Set(input.version.eligibleBranchIds)),
                eligibleAreaIds: Array.from(new Set(input.version.eligibleAreaIds)),
                changeNotes: input.version.changeNotes ?? 'Initial draft',
              },
            },
          },
          include: { versions: true },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'package.created',
          resourceType: 'package',
          resourceId: pkg.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { code: pkg.code, name: pkg.name, versionNumber: 1 },
        });
        return pkg;
      });
      return {
        data: {
          id: created.id,
          code: created.code,
          name: created.name,
          description: created.description,
          serviceType: created.serviceType,
          visibility: created.visibility,
          enabled: created.enabled,
          archivedAt: created.archivedAt?.toISOString() ?? null,
          latestVersionNumber: created.latestVersionNumber,
          publishedVersionId: created.publishedVersionId,
          versions: created.versions.map(serializeVersion),
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('PACKAGE_CODE_TAKEN', 'A package with this code already exists.');
      }
      throw error;
    }
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updatePackageSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.package.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!before) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');
      const updated = await tx.package.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.serviceType !== undefined ? { serviceType: input.serviceType } : {}),
          ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.updated',
        resourceType: 'package',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before: { name: before.name, visibility: before.visibility, enabled: before.enabled },
          after: { name: updated.name, visibility: updated.visibility, enabled: updated.enabled },
        },
      });
      const { tenantId: _omitTenant, ...safePkg } = updated;
      void _omitTenant;
      return { data: safePkg };
    });
  }

  async archive(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.package.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!before) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');
      const updated = await tx.package.update({
        where: { id: before.id },
        data: { archivedAt: new Date(), enabled: false },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.archived',
        resourceType: 'package',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { code: updated.code },
      });
      return { data: { id: updated.id, archivedAt: updated.archivedAt?.toISOString() ?? null } };
    });
  }

  async restore(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.package.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!before) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');
      const updated = await tx.package.update({
        where: { id: before.id },
        data: { archivedAt: null, enabled: true },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.restored',
        resourceType: 'package',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { code: updated.code },
      });
      return { data: { id: updated.id, archivedAt: null, enabled: updated.enabled } };
    });
  }

  async remove(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const pkg = await tx.package.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: { versions: { select: { id: true, state: true } } },
      });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

      const hasPublished = pkg.versions.some((v) => v.state === 'PUBLISHED' || v.state === 'SUPERSEDED');
      if (hasPublished) {
        throw Errors.conflict(
          'PACKAGE_PUBLISHED_DELETE_BLOCKED',
          'Published packages retain historical snapshots and cannot be permanently deleted. Archive it instead.',
        );
      }

      const [serviceCount, subCount, assignmentCount, agreementCount] = await Promise.all([
        tx.subscriberService.count({ where: { tenantId: auth.tenantId!, packageId: pkg.id } }),
        tx.subscription.count({ where: { tenantId: auth.tenantId!, packageId: pkg.id } }),
        tx.resellerPackageAssignment.count({ where: { tenantId: auth.tenantId!, packageId: pkg.id } }),
        tx.customerPriceAgreement.count({ where: { tenantId: auth.tenantId!, packageId: pkg.id } }),
      ]);
      if (serviceCount > 0 || subCount > 0 || assignmentCount > 0 || agreementCount > 0) {
        throw Errors.conflict(
          'PACKAGE_IN_USE',
          `Cannot delete package "${pkg.name}" because it is referenced by ${serviceCount} service(s), ${subCount} subscription(s), ${assignmentCount} reseller assignment(s), and ${agreementCount} price agreement(s). Archive it instead.`,
        );
      }

      await tx.package.delete({ where: { id: pkg.id } });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.deleted',
        resourceType: 'package',
        resourceId: pkg.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { code: pkg.code, name: pkg.name },
      });
      return { data: { deleted: true, id: pkg.id } };
    });
  }

  async createVersion(auth: AuthContext, packageId: string, input: z.infer<typeof createPackageVersionSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const pkg = await tx.package.findFirst({
        where: { id: packageId, tenantId: auth.tenantId! },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

      const base = pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0];
      if (!base) throw Errors.badRequest('PACKAGE_HAS_NO_VERSION', 'Package has no base version to clone.');

      const mergedTaxFee = (input.taxFeeRules ?? (base.taxFeeRules as unknown as TaxFeeRule[])) as TaxFeeRule[];
      const mergedBranchIds = input.eligibleBranchIds ?? base.eligibleBranchIds;
      const mergedAreaIds = input.eligibleAreaIds ?? base.eligibleAreaIds;
      const mergedCycleType = input.billingCycleType ?? base.billingCycleType;
      const mergedCycleDays =
        input.billingCycleDays !== undefined ? input.billingCycleDays : base.billingCycleDays;
      const mergedFixedDay = input.fixedExpiryDay !== undefined ? input.fixedExpiryDay : base.fixedExpiryDay;

      validateBillingCycle({
        billingCycleType: mergedCycleType,
        billingCycleDays: mergedCycleDays,
        fixedExpiryDay: mergedFixedDay,
      });

      await this.validateReferences(tx, auth.tenantId!, {
        radiusPolicyVersionId:
          input.radiusPolicyVersionId !== undefined ? input.radiusPolicyVersionId : base.radiusPolicyVersionId,
        fupRadiusPolicyVersionId:
          input.fupRadiusPolicyVersionId !== undefined
            ? input.fupRadiusPolicyVersionId
            : base.fupRadiusPolicyVersionId,
        eligibleBranchIds: mergedBranchIds,
        eligibleAreaIds: mergedAreaIds,
        taxFeeRules: mergedTaxFee,
      });

      const nextNum = pkg.latestVersionNumber + 1;
      const version = await tx.packageVersion.create({
        data: {
          tenantId: auth.tenantId!,
          packageId: pkg.id,
          versionNumber: nextNum,
          state: 'DRAFT',
          applyMode: input.applyMode ?? base.applyMode,
          billingCycleType: mergedCycleType,
          billingCycleDays: mergedCycleDays,
          fixedExpiryDay: mergedFixedDay,
          fixedExpiryMonth: input.fixedExpiryMonth !== undefined ? input.fixedExpiryMonth : base.fixedExpiryMonth,
          renewalLimit: input.renewalLimit !== undefined ? input.renewalLimit : base.renewalLimit,
          trialEligible: input.trialEligible ?? base.trialEligible,
          graceDays: input.graceDays ?? base.graceDays,
          invoiceDescription:
            input.invoiceDescription !== undefined ? input.invoiceDescription : base.invoiceDescription,
          defaultBillingType: input.defaultBillingType ?? base.defaultBillingType,
          autoRenewDefault: input.autoRenewDefault ?? base.autoRenewDefault,
          autoPaymentDefault: input.autoPaymentDefault ?? base.autoPaymentDefault,
          pool: input.pool !== undefined ? input.pool : base.pool,
          expirePool: input.expirePool !== undefined ? input.expirePool : base.expirePool,
          allowSelfActivation: input.allowSelfActivation ?? base.allowSelfActivation,
          applyToResellers: input.applyToResellers ?? base.applyToResellers,
          durationValue: input.durationValue ?? base.durationValue,
          durationUnit: input.durationUnit ?? base.durationUnit,
          fixedExpiryEnabled: input.fixedExpiryEnabled ?? base.fixedExpiryEnabled,
          fixedExpiryAccountingEnabled:
            input.fixedExpiryAccountingEnabled ?? base.fixedExpiryAccountingEnabled,
          fixedExpiryAccounting:
            input.fixedExpiryAccounting !== undefined ? input.fixedExpiryAccounting : base.fixedExpiryAccounting,
          fixedExpiryTimeEnabled: input.fixedExpiryTimeEnabled ?? base.fixedExpiryTimeEnabled,
          fixedExpiryTime: input.fixedExpiryTime !== undefined ? input.fixedExpiryTime : base.fixedExpiryTime,
          addRemainingDays: input.addRemainingDays ?? base.addRemainingDays,
          downloadKbps: input.downloadKbps ?? base.downloadKbps,
          uploadKbps: input.uploadKbps ?? base.uploadKbps,
          burstDownloadKbps:
            input.burstDownloadKbps !== undefined ? input.burstDownloadKbps : base.burstDownloadKbps,
          burstUploadKbps: input.burstUploadKbps !== undefined ? input.burstUploadKbps : base.burstUploadKbps,
          burstThresholdDownloadKbps:
            input.burstThresholdDownloadKbps !== undefined
              ? input.burstThresholdDownloadKbps
              : base.burstThresholdDownloadKbps,
          burstThresholdUploadKbps:
            input.burstThresholdUploadKbps !== undefined
              ? input.burstThresholdUploadKbps
              : base.burstThresholdUploadKbps,
          burstTimeSeconds:
            input.burstTimeSeconds !== undefined ? input.burstTimeSeconds : base.burstTimeSeconds,
          priority: input.priority ?? base.priority,
          bandwidthAllocationEnabled: input.bandwidthAllocationEnabled ?? base.bandwidthAllocationEnabled,
          addRemainingVolumes: input.addRemainingVolumes ?? base.addRemainingVolumes,
          dataQuotaEnabled: input.dataQuotaEnabled ?? base.dataQuotaEnabled,
          dataQuotaMb: input.dataQuotaMb !== undefined ? input.dataQuotaMb : base.dataQuotaMb,
          dataQuotaExceedAction: input.dataQuotaExceedAction ?? base.dataQuotaExceedAction,
          fupDataEnabled: input.fupDataEnabled ?? base.fupDataEnabled,
          fupDataQuotaMb: input.fupDataQuotaMb !== undefined ? input.fupDataQuotaMb : base.fupDataQuotaMb,
          fupDataDownloadKbps:
            input.fupDataDownloadKbps !== undefined ? input.fupDataDownloadKbps : base.fupDataDownloadKbps,
          fupDataUploadKbps:
            input.fupDataUploadKbps !== undefined ? input.fupDataUploadKbps : base.fupDataUploadKbps,
          addRemainingSession: input.addRemainingSession ?? base.addRemainingSession,
          sessionQuotaEnabled: input.sessionQuotaEnabled ?? base.sessionQuotaEnabled,
          sessionTimeQuotaMinutes:
            input.sessionTimeQuotaMinutes !== undefined
              ? input.sessionTimeQuotaMinutes
              : base.sessionTimeQuotaMinutes,
          sessionQuotaExceedAction: input.sessionQuotaExceedAction ?? base.sessionQuotaExceedAction,
          sessionFupEnabled: input.sessionFupEnabled ?? base.sessionFupEnabled,
          sessionFupDownloadKbps:
            input.sessionFupDownloadKbps !== undefined ? input.sessionFupDownloadKbps : base.sessionFupDownloadKbps,
          sessionFupUploadKbps:
            input.sessionFupUploadKbps !== undefined ? input.sessionFupUploadKbps : base.sessionFupUploadKbps,
          quotaExhaustionBehavior: input.quotaExhaustionBehavior ?? base.quotaExhaustionBehavior,
          expiredBehavior: input.expiredBehavior ?? base.expiredBehavior,
          radiusPolicyVersionId:
            input.radiusPolicyVersionId !== undefined ? input.radiusPolicyVersionId : base.radiusPolicyVersionId,
          fupRadiusPolicyVersionId:
            input.fupRadiusPolicyVersionId !== undefined
              ? input.fupRadiusPolicyVersionId
              : base.fupRadiusPolicyVersionId,
          currency: input.currency ?? base.currency,
          standardRetailMinor: input.standardRetailMinor ?? base.standardRetailMinor,
          baseCostMinor: input.baseCostMinor ?? base.baseCostMinor,
          installationFeeMinor: input.installationFeeMinor ?? base.installationFeeMinor,
          depositMinor: input.depositMinor ?? base.depositMinor,
          renewalChargeMinor:
            input.renewalChargeMinor !== undefined ? input.renewalChargeMinor : base.renewalChargeMinor,
          taxFeeRules: mergedTaxFee as unknown as Prisma.InputJsonValue,
          eligibleBranchIds: Array.from(new Set(mergedBranchIds)),
          eligibleAreaIds: Array.from(new Set(mergedAreaIds)),
          changeNotes: input.changeNotes ?? null,
        },
      });
      await tx.package.update({
        where: { id: pkg.id },
        data: { latestVersionNumber: nextNum },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.version_created',
        resourceType: 'package_version',
        resourceId: version.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { packageId: pkg.id, versionNumber: nextNum, applyMode: version.applyMode },
      });
      return { data: serializeVersion(version) };
    });
  }

  async updateVersion(
    auth: AuthContext,
    packageId: string,
    versionId: string,
    input: z.infer<typeof updatePackageVersionSchema>,
  ) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const version = await tx.packageVersion.findFirst({
        where: { id: versionId, packageId, tenantId: auth.tenantId! },
      });
      if (!version) throw Errors.notFound('PACKAGE_VERSION_NOT_FOUND', 'Package version not found.');
      if (version.state !== 'DRAFT') {
        throw Errors.conflict(
          'PACKAGE_VERSION_IMMUTABLE',
          'Published or superseded package versions are immutable snapshots. Create a new version to edit.',
        );
      }

      const nextCycleType = input.billingCycleType ?? version.billingCycleType;
      const nextCycleDays =
        input.billingCycleDays !== undefined ? input.billingCycleDays : version.billingCycleDays;
      const nextFixedDay = input.fixedExpiryDay !== undefined ? input.fixedExpiryDay : version.fixedExpiryDay;
      validateBillingCycle({
        billingCycleType: nextCycleType,
        billingCycleDays: nextCycleDays,
        fixedExpiryDay: nextFixedDay,
      });

      await this.validateReferences(tx, auth.tenantId!, {
        radiusPolicyVersionId: input.radiusPolicyVersionId,
        fupRadiusPolicyVersionId: input.fupRadiusPolicyVersionId,
        eligibleBranchIds: input.eligibleBranchIds,
        eligibleAreaIds: input.eligibleAreaIds,
        taxFeeRules: input.taxFeeRules,
      });

      const updated = await tx.packageVersion.update({
        where: { id: version.id },
        data: {
          ...(input.applyMode !== undefined ? { applyMode: input.applyMode } : {}),
          ...(input.billingCycleType !== undefined ? { billingCycleType: input.billingCycleType } : {}),
          ...(input.billingCycleDays !== undefined ? { billingCycleDays: input.billingCycleDays } : {}),
          ...(input.fixedExpiryDay !== undefined ? { fixedExpiryDay: input.fixedExpiryDay } : {}),
          ...(input.fixedExpiryMonth !== undefined ? { fixedExpiryMonth: input.fixedExpiryMonth } : {}),
          ...(input.renewalLimit !== undefined ? { renewalLimit: input.renewalLimit } : {}),
          ...(input.trialEligible !== undefined ? { trialEligible: input.trialEligible } : {}),
          ...(input.graceDays !== undefined ? { graceDays: input.graceDays } : {}),
          ...(input.invoiceDescription !== undefined ? { invoiceDescription: input.invoiceDescription } : {}),
          ...(input.defaultBillingType !== undefined ? { defaultBillingType: input.defaultBillingType } : {}),
          ...(input.autoRenewDefault !== undefined ? { autoRenewDefault: input.autoRenewDefault } : {}),
          ...(input.autoPaymentDefault !== undefined ? { autoPaymentDefault: input.autoPaymentDefault } : {}),
          ...(input.pool !== undefined ? { pool: input.pool } : {}),
          ...(input.expirePool !== undefined ? { expirePool: input.expirePool } : {}),
          ...(input.allowSelfActivation !== undefined ? { allowSelfActivation: input.allowSelfActivation } : {}),
          ...(input.applyToResellers !== undefined ? { applyToResellers: input.applyToResellers } : {}),
          ...(input.durationValue !== undefined ? { durationValue: input.durationValue } : {}),
          ...(input.durationUnit !== undefined ? { durationUnit: input.durationUnit } : {}),
          ...(input.fixedExpiryEnabled !== undefined ? { fixedExpiryEnabled: input.fixedExpiryEnabled } : {}),
          ...(input.fixedExpiryAccountingEnabled !== undefined
            ? { fixedExpiryAccountingEnabled: input.fixedExpiryAccountingEnabled }
            : {}),
          ...(input.fixedExpiryAccounting !== undefined
            ? { fixedExpiryAccounting: input.fixedExpiryAccounting }
            : {}),
          ...(input.fixedExpiryTimeEnabled !== undefined
            ? { fixedExpiryTimeEnabled: input.fixedExpiryTimeEnabled }
            : {}),
          ...(input.fixedExpiryTime !== undefined ? { fixedExpiryTime: input.fixedExpiryTime } : {}),
          ...(input.addRemainingDays !== undefined ? { addRemainingDays: input.addRemainingDays } : {}),
          ...(input.downloadKbps !== undefined ? { downloadKbps: input.downloadKbps } : {}),
          ...(input.uploadKbps !== undefined ? { uploadKbps: input.uploadKbps } : {}),
          ...(input.burstDownloadKbps !== undefined ? { burstDownloadKbps: input.burstDownloadKbps } : {}),
          ...(input.burstUploadKbps !== undefined ? { burstUploadKbps: input.burstUploadKbps } : {}),
          ...(input.burstThresholdDownloadKbps !== undefined
            ? { burstThresholdDownloadKbps: input.burstThresholdDownloadKbps }
            : {}),
          ...(input.burstThresholdUploadKbps !== undefined
            ? { burstThresholdUploadKbps: input.burstThresholdUploadKbps }
            : {}),
          ...(input.burstTimeSeconds !== undefined ? { burstTimeSeconds: input.burstTimeSeconds } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.bandwidthAllocationEnabled !== undefined
            ? { bandwidthAllocationEnabled: input.bandwidthAllocationEnabled }
            : {}),
          ...(input.addRemainingVolumes !== undefined ? { addRemainingVolumes: input.addRemainingVolumes } : {}),
          ...(input.dataQuotaEnabled !== undefined ? { dataQuotaEnabled: input.dataQuotaEnabled } : {}),
          ...(input.dataQuotaMb !== undefined ? { dataQuotaMb: input.dataQuotaMb } : {}),
          ...(input.dataQuotaExceedAction !== undefined
            ? { dataQuotaExceedAction: input.dataQuotaExceedAction }
            : {}),
          ...(input.fupDataEnabled !== undefined ? { fupDataEnabled: input.fupDataEnabled } : {}),
          ...(input.fupDataQuotaMb !== undefined ? { fupDataQuotaMb: input.fupDataQuotaMb } : {}),
          ...(input.fupDataDownloadKbps !== undefined ? { fupDataDownloadKbps: input.fupDataDownloadKbps } : {}),
          ...(input.fupDataUploadKbps !== undefined ? { fupDataUploadKbps: input.fupDataUploadKbps } : {}),
          ...(input.addRemainingSession !== undefined ? { addRemainingSession: input.addRemainingSession } : {}),
          ...(input.sessionQuotaEnabled !== undefined ? { sessionQuotaEnabled: input.sessionQuotaEnabled } : {}),
          ...(input.sessionTimeQuotaMinutes !== undefined
            ? { sessionTimeQuotaMinutes: input.sessionTimeQuotaMinutes }
            : {}),
          ...(input.sessionQuotaExceedAction !== undefined
            ? { sessionQuotaExceedAction: input.sessionQuotaExceedAction }
            : {}),
          ...(input.sessionFupEnabled !== undefined ? { sessionFupEnabled: input.sessionFupEnabled } : {}),
          ...(input.sessionFupDownloadKbps !== undefined
            ? { sessionFupDownloadKbps: input.sessionFupDownloadKbps }
            : {}),
          ...(input.sessionFupUploadKbps !== undefined ? { sessionFupUploadKbps: input.sessionFupUploadKbps } : {}),
          ...(input.quotaExhaustionBehavior !== undefined
            ? { quotaExhaustionBehavior: input.quotaExhaustionBehavior }
            : {}),
          ...(input.expiredBehavior !== undefined ? { expiredBehavior: input.expiredBehavior } : {}),
          ...(input.radiusPolicyVersionId !== undefined
            ? { radiusPolicyVersionId: input.radiusPolicyVersionId }
            : {}),
          ...(input.fupRadiusPolicyVersionId !== undefined
            ? { fupRadiusPolicyVersionId: input.fupRadiusPolicyVersionId }
            : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.standardRetailMinor !== undefined
            ? { standardRetailMinor: input.standardRetailMinor }
            : {}),
          ...(input.baseCostMinor !== undefined ? { baseCostMinor: input.baseCostMinor } : {}),
          ...(input.installationFeeMinor !== undefined
            ? { installationFeeMinor: input.installationFeeMinor }
            : {}),
          ...(input.depositMinor !== undefined ? { depositMinor: input.depositMinor } : {}),
          ...(input.renewalChargeMinor !== undefined ? { renewalChargeMinor: input.renewalChargeMinor } : {}),
          ...(input.taxFeeRules !== undefined
            ? { taxFeeRules: input.taxFeeRules as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.eligibleBranchIds !== undefined
            ? { eligibleBranchIds: Array.from(new Set(input.eligibleBranchIds)) }
            : {}),
          ...(input.eligibleAreaIds !== undefined
            ? { eligibleAreaIds: Array.from(new Set(input.eligibleAreaIds)) }
            : {}),
          ...(input.changeNotes !== undefined ? { changeNotes: input.changeNotes } : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.version_updated',
        resourceType: 'package_version',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { packageId, versionNumber: updated.versionNumber },
      });
      return { data: serializeVersion(updated) };
    });
  }

  async publishVersion(auth: AuthContext, packageId: string, versionId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const pkg = await tx.package.findFirst({ where: { id: packageId, tenantId: auth.tenantId! } });
      if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

      const version = await tx.packageVersion.findFirst({
        where: { id: versionId, packageId, tenantId: auth.tenantId! },
      });
      if (!version) throw Errors.notFound('PACKAGE_VERSION_NOT_FOUND', 'Package version not found.');
      if (version.state !== 'DRAFT') {
        throw Errors.conflict('ALREADY_PUBLISHED', 'Only DRAFT package versions can be published.');
      }

      if (pkg.publishedVersionId) {
        await tx.packageVersion.updateMany({
          where: { id: pkg.publishedVersionId, tenantId: auth.tenantId!, state: 'PUBLISHED' },
          data: { state: 'SUPERSEDED' },
        });
      }

      const publishedAt = new Date();
      const snapshot = {
        packageId: pkg.id,
        packageCode: pkg.code,
        packageName: pkg.name,
        serviceType: pkg.serviceType,
        versionId: version.id,
        versionNumber: version.versionNumber,
        applyMode: version.applyMode,
        billingCycleType: version.billingCycleType,
        billingCycleDays: version.billingCycleDays,
        fixedExpiryDay: version.fixedExpiryDay,
        fixedExpiryMonth: version.fixedExpiryMonth,
        renewalLimit: version.renewalLimit,
        trialEligible: version.trialEligible,
        graceDays: version.graceDays,
        invoiceDescription: version.invoiceDescription,
        defaultBillingType: version.defaultBillingType,
        autoRenewDefault: version.autoRenewDefault,
        autoPaymentDefault: version.autoPaymentDefault,
        pool: version.pool,
        expirePool: version.expirePool,
        allowSelfActivation: version.allowSelfActivation,
        applyToResellers: version.applyToResellers,
        durationValue: version.durationValue,
        durationUnit: version.durationUnit,
        fixedExpiryEnabled: version.fixedExpiryEnabled,
        fixedExpiryAccountingEnabled: version.fixedExpiryAccountingEnabled,
        fixedExpiryAccounting: version.fixedExpiryAccounting,
        fixedExpiryTimeEnabled: version.fixedExpiryTimeEnabled,
        fixedExpiryTime: version.fixedExpiryTime,
        addRemainingDays: version.addRemainingDays,
        downloadKbps: version.downloadKbps,
        uploadKbps: version.uploadKbps,
        burstDownloadKbps: version.burstDownloadKbps,
        burstUploadKbps: version.burstUploadKbps,
        burstThresholdDownloadKbps: version.burstThresholdDownloadKbps,
        burstThresholdUploadKbps: version.burstThresholdUploadKbps,
        burstTimeSeconds: version.burstTimeSeconds,
        priority: version.priority,
        bandwidthAllocationEnabled: version.bandwidthAllocationEnabled,
        addRemainingVolumes: version.addRemainingVolumes,
        dataQuotaEnabled: version.dataQuotaEnabled,
        dataQuotaMb: version.dataQuotaMb !== null ? version.dataQuotaMb.toString() : null,
        dataQuotaExceedAction: version.dataQuotaExceedAction,
        fupDataEnabled: version.fupDataEnabled,
        fupDataQuotaMb: version.fupDataQuotaMb !== null ? version.fupDataQuotaMb.toString() : null,
        fupDataDownloadKbps: version.fupDataDownloadKbps,
        fupDataUploadKbps: version.fupDataUploadKbps,
        addRemainingSession: version.addRemainingSession,
        sessionQuotaEnabled: version.sessionQuotaEnabled,
        sessionTimeQuotaMinutes: version.sessionTimeQuotaMinutes,
        sessionQuotaExceedAction: version.sessionQuotaExceedAction,
        sessionFupEnabled: version.sessionFupEnabled,
        sessionFupDownloadKbps: version.sessionFupDownloadKbps,
        sessionFupUploadKbps: version.sessionFupUploadKbps,
        quotaExhaustionBehavior: version.quotaExhaustionBehavior,
        expiredBehavior: version.expiredBehavior,
        radiusPolicyVersionId: version.radiusPolicyVersionId,
        fupRadiusPolicyVersionId: version.fupRadiusPolicyVersionId,
        eligibleBranchIds: version.eligibleBranchIds,
        eligibleAreaIds: version.eligibleAreaIds,
        currency: version.currency,
        standardRetailMinor: version.standardRetailMinor.toString(),
        baseCostMinor: version.baseCostMinor.toString(),
        installationFeeMinor: version.installationFeeMinor.toString(),
        depositMinor: version.depositMinor.toString(),
        renewalChargeMinor: version.renewalChargeMinor !== null ? version.renewalChargeMinor.toString() : null,
        taxFeeRules: version.taxFeeRules,
        changeNotes: version.changeNotes,
        publishedAt: publishedAt.toISOString(),
      };

      const published = await tx.packageVersion.update({
        where: { id: version.id },
        data: {
          state: 'PUBLISHED',
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          publishedAt,
          publishedByUserId: auth.userId,
        },
      });
      await tx.package.update({
        where: { id: pkg.id },
        data: { publishedVersionId: published.id },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'package.version_published',
        resourceType: 'package_version',
        resourceId: published.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          packageId: pkg.id,
          packageCode: pkg.code,
          versionNumber: published.versionNumber,
          applyMode: published.applyMode,
          previousPublishedVersionId: pkg.publishedVersionId,
        },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'package',
        aggregateId: pkg.id,
        type: 'catalog.package_version_published',
        correlationId: auth.requestId,
        payload: {
          packageId: pkg.id,
          versionId: published.id,
          versionNumber: published.versionNumber,
          applyMode: published.applyMode,
          applyToResellers: published.applyToResellers,
        },
      });

      return { data: serializeVersion(published) };
    });
  }
}
