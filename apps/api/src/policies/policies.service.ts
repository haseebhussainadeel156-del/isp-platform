import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { Prisma } from '@isp/database';
import {
  canonicalJson,
  compileRadiusPolicyPreview,
  computeSpecChecksum,
  isValidTimeZone,
  reconcileOfflineTransition,
  resolveAllocationAt,
  validateAllocationRule,
  type BandwidthRate,
  type OverlapStrategy,
  type RadiusPolicySpec,
} from '@isp/domain';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';

export const radiusExtraAttributeSchema = z.object({
  attribute: z.string().trim().min(1).max(120),
  value: z.string().trim().min(1).max(255),
  vendor: z.string().trim().min(1).max(80).optional(),
  attrType: z.enum(['CHECK', 'REPLY']).optional(),
  op: z.enum([':=', '=', '+=', '==', '!=', '>=', '<=', '=~']).optional(),
});

export const radiusPolicySpecSchema = z.object({
  downloadKbps: z.number().int().min(64).max(100_000_000),
  uploadKbps: z.number().int().min(64).max(100_000_000),
  burstDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstThresholdDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstThresholdUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstTimeSeconds: z.number().int().min(1).max(3600).nullable().optional(),
  burstTimeUploadSeconds: z.number().int().min(1).max(3600).nullable().optional(),
  burstTimeDownloadSeconds: z.number().int().min(1).max(3600).nullable().optional(),
  priority: z.number().int().min(1).max(8).nullable().optional(),
  addressList: z.string().trim().min(1).max(80).nullable().optional(),
  ipv4Pool: z.string().trim().min(1).max(80).nullable().optional(),
  staticIpv4: z.string().trim().min(7).max(45).nullable().optional(),
  ipv6PrefixPool: z.string().trim().min(1).max(80).nullable().optional(),
  delegatedIpv6PrefixPool: z.string().trim().min(1).max(80).nullable().optional(),
  vlanId: z.number().int().min(1).max(4094).nullable().optional(),
  vrf: z.string().trim().min(1).max(80).nullable().optional(),
  routingRealm: z.string().trim().min(1).max(80).nullable().optional(),
  dnsServers: z.array(z.string().trim().min(3).max(45)).max(4).optional(),
  sessionTimeoutSeconds: z.number().int().min(60).max(31_536_000).nullable().optional(),
  idleTimeoutSeconds: z.number().int().min(30).max(86_400).nullable().optional(),
  simultaneousSessions: z.number().int().min(1).max(100).nullable().optional(),
  allowedService: z.string().trim().min(1).max(64).nullable().optional(),
  quotaProfile: z.string().trim().min(1).max(80).nullable().optional(),
  expiredFallbackProfile: z.string().trim().min(1).max(80).nullable().optional(),
  disabledFallbackProfile: z.string().trim().min(1).max(80).nullable().optional(),
  extraAttributes: z.array(radiusExtraAttributeSchema).max(50).optional(),
});

const bandwidthRateSchema = z.object({
  downloadKbps: z.number().int().min(64).max(100_000_000),
  uploadKbps: z.number().int().min(64).max(100_000_000),
  burstDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  queuePriority: z.number().int().min(1).max(8).nullable().optional(),
});

export const createPolicySchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,32}$/, 'Use 2-32 letters, digits, hyphen, or underscore.'),
  description: z.string().trim().max(500).nullable().optional(),
  overlapStrategy: z.enum(['HIGHEST_PRIORITY', 'MOST_SPECIFIC', 'LOWEST_RATE']).default('HIGHEST_PRIORITY'),
  minDebounceSeconds: z.number().int().min(0).max(86400).default(300),
  fallbackRate: bandwidthRateSchema.nullable().optional(),
  spec: radiusPolicySpecSchema,
  changeNotes: z.string().trim().max(400).nullable().optional(),
});

export const updatePolicySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
    overlapStrategy: z.enum(['HIGHEST_PRIORITY', 'MOST_SPECIFIC', 'LOWEST_RATE']).optional(),
    minDebounceSeconds: z.number().int().min(0).max(86400).optional(),
    fallbackRate: bandwidthRateSchema.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const createPolicyVersionSchema = z.object({
  spec: radiusPolicySpecSchema.optional(),
  changeNotes: z.string().trim().max(400).nullable().optional(),
});

export const updatePolicyVersionSchema = z.object({
  spec: radiusPolicySpecSchema,
  changeNotes: z.string().trim().max(400).nullable().optional(),
});

export const previewPolicySchema = z.object({
  targetVendor: z.enum(['GENERIC_RFC', 'MIKROTIK_STUB']).default('MIKROTIK_STUB'),
});

export const createAllocationRuleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  priority: z.number().int().min(0).max(1000).default(10),
  enabled: z.boolean().default(true),
  downloadKbps: z.number().int().min(64).max(100_000_000),
  uploadKbps: z.number().int().min(64).max(100_000_000),
  burstDownloadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  burstUploadKbps: z.number().int().min(64).max(100_000_000).nullable().optional(),
  queuePriority: z.number().int().min(1).max(8).nullable().optional(),
});

export const updateAllocationRuleSchema = createAllocationRuleSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  'Provide at least one field to update.',
);

export const evaluateAllocationSchema = z.object({
  instantIso: z.string().datetime({ offset: true }),
  timeZone: z.string().refine(isValidTimeZone, 'Must be a valid IANA timezone, e.g. Asia/Karachi'),
  lastEffectiveRuleId: z.string().uuid().nullable().optional(),
  lastTransitionAtIso: z.string().datetime({ offset: true }).nullable().optional(),
});

function toVersion(v: {
  id: string;
  policyId: string;
  versionNumber: number;
  state: string;
  spec: unknown;
  previewSnapshot: unknown;
  previewDigest: string | null;
  previewedAt: Date | null;
  publishedAt: Date | null;
  changeNotes: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: v.id,
    policyId: v.policyId,
    versionNumber: v.versionNumber,
    state: v.state,
    spec: v.spec as RadiusPolicySpec,
    previewSnapshot: v.previewSnapshot,
    previewDigest: v.previewDigest,
    previewedAt: v.previewedAt?.toISOString() ?? null,
    publishedAt: v.publishedAt?.toISOString() ?? null,
    changeNotes: v.changeNotes,
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  };
}

function toAllocationRule(r: {
  id: string;
  policyId: string;
  name: string;
  daysOfWeek: number[];
  startMinute: number;
  endMinute: number;
  priority: number;
  enabled: boolean;
  downloadKbps: number;
  uploadKbps: number;
  burstDownloadKbps: number | null;
  burstUploadKbps: number | null;
  queuePriority: number | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: r.id,
    policyId: r.policyId,
    name: r.name,
    daysOfWeek: r.daysOfWeek,
    startMinute: r.startMinute,
    endMinute: r.endMinute,
    priority: r.priority,
    enabled: r.enabled,
    downloadKbps: r.downloadKbps,
    uploadKbps: r.uploadKbps,
    burstDownloadKbps: r.burstDownloadKbps,
    burstUploadKbps: r.burstUploadKbps,
    queuePriority: r.queuePriority,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

@Injectable()
export class PoliciesService {
  constructor(private readonly db: DatabaseService) {}

  async list(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const policies = await tx.radiusPolicy.findMany({
        where: { tenantId: auth.tenantId! },
        include: {
          versions: { orderBy: { versionNumber: 'desc' }, take: 5 },
          _count: { select: { allocationRules: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
      });
      return {
        data: policies.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          description: p.description,
          status: p.status,
          overlapStrategy: p.overlapStrategy,
          minDebounceSeconds: p.minDebounceSeconds,
          fallbackRate: p.fallbackRate,
          latestVersionNumber: p.latestVersionNumber,
          publishedVersionId: p.publishedVersionId,
          allocationRuleCount: p._count.allocationRules,
          versions: p.versions.map(toVersion),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        })),
      };
    });
  }

  async getOne(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const policy = await tx.radiusPolicy.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: {
          versions: { orderBy: { versionNumber: 'desc' } },
          allocationRules: { orderBy: [{ priority: 'desc' }, { name: 'asc' }] },
        },
      });
      if (!policy) throw Errors.notFound('POLICY_NOT_FOUND', 'RADIUS policy not found.');
      return {
        data: {
          id: policy.id,
          code: policy.code,
          name: policy.name,
          description: policy.description,
          status: policy.status,
          overlapStrategy: policy.overlapStrategy,
          minDebounceSeconds: policy.minDebounceSeconds,
          fallbackRate: policy.fallbackRate,
          latestVersionNumber: policy.latestVersionNumber,
          publishedVersionId: policy.publishedVersionId,
          versions: policy.versions.map(toVersion),
          allocationRules: policy.allocationRules.map(toAllocationRule),
          createdAt: policy.createdAt.toISOString(),
          updatedAt: policy.updatedAt.toISOString(),
        },
      };
    });
  }

  async create(auth: AuthContext, input: z.infer<typeof createPolicySchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const policy = await tx.radiusPolicy.create({
          data: {
            tenantId: auth.tenantId!,
            code: input.code.toUpperCase(),
            name: input.name,
            description: input.description ?? null,
            overlapStrategy: input.overlapStrategy,
            minDebounceSeconds: input.minDebounceSeconds,
            fallbackRate: (input.fallbackRate ?? Prisma.DbNull) as Prisma.InputJsonValue,
            latestVersionNumber: 1,
            versions: {
              create: {
                tenantId: auth.tenantId!,
                versionNumber: 1,
                state: 'DRAFT',
                spec: input.spec as unknown as Prisma.InputJsonValue,
                changeNotes: input.changeNotes ?? 'Initial draft',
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
          action: 'radius_policy.created',
          resourceType: 'radius_policy',
          resourceId: policy.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { code: policy.code, name: policy.name, versionNumber: 1 },
        });
        return policy;
      });
      return {
        data: {
          id: created.id,
          code: created.code,
          name: created.name,
          description: created.description,
          status: created.status,
          overlapStrategy: created.overlapStrategy,
          minDebounceSeconds: created.minDebounceSeconds,
          fallbackRate: created.fallbackRate,
          latestVersionNumber: created.latestVersionNumber,
          publishedVersionId: created.publishedVersionId,
          versions: created.versions.map(toVersion),
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('POLICY_CODE_TAKEN', 'A RADIUS policy with this code already exists.');
      }
      throw error;
    }
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updatePolicySchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.radiusPolicy.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!before) throw Errors.notFound('POLICY_NOT_FOUND', 'RADIUS policy not found.');
      const updated = await tx.radiusPolicy.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.overlapStrategy !== undefined ? { overlapStrategy: input.overlapStrategy } : {}),
          ...(input.minDebounceSeconds !== undefined ? { minDebounceSeconds: input.minDebounceSeconds } : {}),
          ...(input.fallbackRate !== undefined
            ? { fallbackRate: (input.fallbackRate ?? Prisma.DbNull) as Prisma.InputJsonValue }
            : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'radius_policy.updated',
        resourceType: 'radius_policy',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before: { name: before.name, status: before.status, overlapStrategy: before.overlapStrategy },
          after: { name: updated.name, status: updated.status, overlapStrategy: updated.overlapStrategy },
        },
      });
      const { tenantId: _omitTenant, ...safePolicy } = updated;
      void _omitTenant;
      return { data: safePolicy };
    });
  }

  async createVersion(auth: AuthContext, policyId: string, input: z.infer<typeof createPolicyVersionSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const policy = await tx.radiusPolicy.findFirst({
        where: { id: policyId, tenantId: auth.tenantId! },
        include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
      });
      if (!policy) throw Errors.notFound('POLICY_NOT_FOUND', 'RADIUS policy not found.');

      const baseSpec = policy.versions[0]?.spec;
      const nextSpec = input.spec ?? baseSpec;
      if (!nextSpec) throw Errors.badRequest('SPEC_REQUIRED', 'Policy specification is required.');

      const nextNum = policy.latestVersionNumber + 1;
      const version = await tx.radiusPolicyVersion.create({
        data: {
          tenantId: auth.tenantId!,
          policyId: policy.id,
          versionNumber: nextNum,
          state: 'DRAFT',
          spec: nextSpec as unknown as Prisma.InputJsonValue,
          changeNotes: input.changeNotes ?? null,
        },
      });
      await tx.radiusPolicy.update({
        where: { id: policy.id },
        data: { latestVersionNumber: nextNum },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'radius_policy.version_created',
        resourceType: 'radius_policy_version',
        resourceId: version.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { policyId: policy.id, versionNumber: nextNum },
      });
      return { data: toVersion(version) };
    });
  }

  async updateVersion(
    auth: AuthContext,
    policyId: string,
    versionId: string,
    input: z.infer<typeof updatePolicyVersionSchema>,
  ) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const version = await tx.radiusPolicyVersion.findFirst({
        where: { id: versionId, policyId, tenantId: auth.tenantId! },
      });
      if (!version) throw Errors.notFound('POLICY_VERSION_NOT_FOUND', 'RADIUS policy version not found.');
      if (version.state !== 'DRAFT') {
        throw Errors.conflict(
          'POLICY_VERSION_IMMUTABLE',
          'Published or superseded policy versions are immutable. Create a new version to make changes.',
        );
      }
      // Clear preview digest when spec changes so activation always requires a fresh preview.
      const updated = await tx.radiusPolicyVersion.update({
        where: { id: version.id },
        data: {
          spec: input.spec as unknown as Prisma.InputJsonValue,
          ...(input.changeNotes !== undefined ? { changeNotes: input.changeNotes } : {}),
          previewSnapshot: Prisma.DbNull,
          previewDigest: null,
          previewedAt: null,
          previewedByUserId: null,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'radius_policy.version_updated',
        resourceType: 'radius_policy_version',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { policyId, versionNumber: updated.versionNumber },
      });
      return { data: toVersion(updated) };
    });
  }

  async previewVersion(
    auth: AuthContext,
    policyId: string,
    versionId: string,
    input: z.infer<typeof previewPolicySchema>,
  ) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const version = await tx.radiusPolicyVersion.findFirst({
        where: { id: versionId, policyId, tenantId: auth.tenantId! },
      });
      if (!version) throw Errors.notFound('POLICY_VERSION_NOT_FOUND', 'RADIUS policy version not found.');

      const preview = compileRadiusPolicyPreview(version.spec as unknown as RadiusPolicySpec, input.targetVendor);
      const updated = await tx.radiusPolicyVersion.update({
        where: { id: version.id },
        data: {
          previewSnapshot: {
            targetVendor: preview.targetVendor,
            wouldSend: preview.wouldSend,
            warnings: preview.warnings,
            specChecksum: preview.specChecksum,
          } as unknown as Prisma.InputJsonValue,
          previewDigest: preview.specChecksum,
          previewedAt: new Date(),
          previewedByUserId: auth.userId,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'radius_policy.previewed',
        resourceType: 'radius_policy_version',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          policyId,
          versionNumber: updated.versionNumber,
          targetVendor: preview.targetVendor,
          warningCount: preview.warnings.length,
          specChecksum: preview.specChecksum,
        },
      });
      return {
        data: {
          versionId: updated.id,
          versionNumber: updated.versionNumber,
          targetVendor: preview.targetVendor,
          wouldSend: preview.wouldSend,
          warnings: preview.warnings,
          specChecksum: preview.specChecksum,
          previewedAt: updated.previewedAt?.toISOString() ?? null,
        },
      };
    });
  }

  async publishVersion(auth: AuthContext, policyId: string, versionId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const policy = await tx.radiusPolicy.findFirst({ where: { id: policyId, tenantId: auth.tenantId! } });
      if (!policy) throw Errors.notFound('POLICY_NOT_FOUND', 'RADIUS policy not found.');

      const version = await tx.radiusPolicyVersion.findFirst({
        where: { id: versionId, policyId, tenantId: auth.tenantId! },
      });
      if (!version) throw Errors.notFound('POLICY_VERSION_NOT_FOUND', 'RADIUS policy version not found.');
      if (version.state !== 'DRAFT') {
        throw Errors.conflict('ALREADY_PUBLISHED', 'Only DRAFT versions can be published.');
      }

      const currentChecksum = computeSpecChecksum(canonicalJson(version.spec));
      if (!version.previewDigest || version.previewDigest !== currentChecksum) {
        throw Errors.conflict(
          'PREVIEW_REQUIRED',
          'Run the compile preview on this exact policy version before publishing.',
        );
      }

      if (policy.publishedVersionId) {
        await tx.radiusPolicyVersion.updateMany({
          where: { id: policy.publishedVersionId, tenantId: auth.tenantId!, state: 'PUBLISHED' },
          data: { state: 'SUPERSEDED' },
        });
      }

      const published = await tx.radiusPolicyVersion.update({
        where: { id: version.id },
        data: {
          state: 'PUBLISHED',
          publishedAt: new Date(),
          publishedByUserId: auth.userId,
        },
      });
      await tx.radiusPolicy.update({
        where: { id: policy.id },
        data: { publishedVersionId: published.id },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'radius_policy.published',
        resourceType: 'radius_policy_version',
        resourceId: published.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          policyId: policy.id,
          versionNumber: published.versionNumber,
          previousPublishedVersionId: policy.publishedVersionId,
          specChecksum: currentChecksum,
        },
      });
      return { data: toVersion(published) };
    });
  }

  // --- E4: Allocation Rules ---

  async addAllocationRule(auth: AuthContext, policyId: string, input: z.infer<typeof createAllocationRuleSchema>) {
    const check = validateAllocationRule({
      id: 'new',
      name: input.name,
      daysOfWeek: input.daysOfWeek,
      startMinute: input.startMinute,
      endMinute: input.endMinute,
      priority: input.priority,
      enabled: input.enabled,
      rate: {
        downloadKbps: input.downloadKbps,
        uploadKbps: input.uploadKbps,
        burstDownloadKbps: input.burstDownloadKbps ?? null,
        burstUploadKbps: input.burstUploadKbps ?? null,
        queuePriority: input.queuePriority ?? null,
      },
    });
    if (!check.ok) throw Errors.validation(check.error);

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const policy = await tx.radiusPolicy.findFirst({ where: { id: policyId, tenantId: auth.tenantId! } });
      if (!policy) throw Errors.notFound('POLICY_NOT_FOUND', 'RADIUS policy not found.');

      const rule = await tx.allocationRule.create({
        data: {
          tenantId: auth.tenantId!,
          policyId: policy.id,
          name: input.name,
          daysOfWeek: Array.from(new Set(input.daysOfWeek)).sort(),
          startMinute: input.startMinute,
          endMinute: input.endMinute,
          priority: input.priority,
          enabled: input.enabled,
          downloadKbps: input.downloadKbps,
          uploadKbps: input.uploadKbps,
          burstDownloadKbps: input.burstDownloadKbps ?? null,
          burstUploadKbps: input.burstUploadKbps ?? null,
          queuePriority: input.queuePriority ?? null,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'allocation_rule.created',
        resourceType: 'allocation_rule',
        resourceId: rule.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { policyId, name: rule.name, startMinute: rule.startMinute, endMinute: rule.endMinute },
      });
      return { data: toAllocationRule(rule) };
    });
  }

  async updateAllocationRule(
    auth: AuthContext,
    policyId: string,
    ruleId: string,
    input: z.infer<typeof updateAllocationRuleSchema>,
  ) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.allocationRule.findFirst({
        where: { id: ruleId, policyId, tenantId: auth.tenantId! },
      });
      if (!before) throw Errors.notFound('ALLOCATION_RULE_NOT_FOUND', 'Allocation rule not found.');

      const merged = {
        name: input.name ?? before.name,
        daysOfWeek: input.daysOfWeek ? Array.from(new Set(input.daysOfWeek)).sort() : before.daysOfWeek,
        startMinute: input.startMinute ?? before.startMinute,
        endMinute: input.endMinute ?? before.endMinute,
        priority: input.priority ?? before.priority,
        enabled: input.enabled ?? before.enabled,
        downloadKbps: input.downloadKbps ?? before.downloadKbps,
        uploadKbps: input.uploadKbps ?? before.uploadKbps,
        burstDownloadKbps:
          input.burstDownloadKbps !== undefined ? input.burstDownloadKbps : before.burstDownloadKbps,
        burstUploadKbps: input.burstUploadKbps !== undefined ? input.burstUploadKbps : before.burstUploadKbps,
        queuePriority: input.queuePriority !== undefined ? input.queuePriority : before.queuePriority,
      };
      const check = validateAllocationRule({
        id: before.id,
        ...merged,
        rate: {
          downloadKbps: merged.downloadKbps,
          uploadKbps: merged.uploadKbps,
          burstDownloadKbps: merged.burstDownloadKbps,
          burstUploadKbps: merged.burstUploadKbps,
          queuePriority: merged.queuePriority,
        },
      });
      if (!check.ok) throw Errors.validation(check.error);

      const updated = await tx.allocationRule.update({
        where: { id: before.id },
        data: merged,
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'allocation_rule.updated',
        resourceType: 'allocation_rule',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { policyId, name: updated.name, enabled: updated.enabled },
      });
      return { data: toAllocationRule(updated) };
    });
  }

  async deleteAllocationRule(auth: AuthContext, policyId: string, ruleId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rule = await tx.allocationRule.findFirst({
        where: { id: ruleId, policyId, tenantId: auth.tenantId! },
      });
      if (!rule) throw Errors.notFound('ALLOCATION_RULE_NOT_FOUND', 'Allocation rule not found.');
      await tx.allocationRule.delete({ where: { id: rule.id } });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'allocation_rule.deleted',
        resourceType: 'allocation_rule',
        resourceId: rule.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { policyId, name: rule.name },
      });
      return { data: { deleted: true, id: rule.id } };
    });
  }

  async evaluateAllocations(auth: AuthContext, policyId: string, input: z.infer<typeof evaluateAllocationSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const policy = await tx.radiusPolicy.findFirst({
        where: { id: policyId, tenantId: auth.tenantId! },
        include: {
          versions: { orderBy: { versionNumber: 'desc' } },
          allocationRules: true,
        },
      });
      if (!policy) throw Errors.notFound('POLICY_NOT_FOUND', 'RADIUS policy not found.');

      const activeVersion =
        policy.versions.find((v) => v.id === policy.publishedVersionId) ?? policy.versions[0];
      if (!activeVersion) throw Errors.badRequest('POLICY_EMPTY', 'Policy has no versions yet.');

      const spec = activeVersion.spec as unknown as RadiusPolicySpec;
      const baseRate: BandwidthRate = {
        downloadKbps: spec.downloadKbps,
        uploadKbps: spec.uploadKbps,
        burstDownloadKbps: spec.burstDownloadKbps ?? null,
        burstUploadKbps: spec.burstUploadKbps ?? null,
        queuePriority: spec.priority ?? null,
      };
      const rules = policy.allocationRules.map((r) => ({
        id: r.id,
        name: r.name,
        daysOfWeek: r.daysOfWeek,
        startMinute: r.startMinute,
        endMinute: r.endMinute,
        priority: r.priority,
        enabled: r.enabled,
        rate: {
          downloadKbps: r.downloadKbps,
          uploadKbps: r.uploadKbps,
          burstDownloadKbps: r.burstDownloadKbps,
          burstUploadKbps: r.burstUploadKbps,
          queuePriority: r.queuePriority,
        },
      }));
      const config = {
        overlapStrategy: policy.overlapStrategy as OverlapStrategy,
        fallbackRate: (policy.fallbackRate as unknown as BandwidthRate | null) ?? null,
        minDebounceSeconds: policy.minDebounceSeconds,
      };
      const instant = new Date(input.instantIso);

      if (input.lastTransitionAtIso !== undefined && input.lastTransitionAtIso !== null) {
        const result = reconcileOfflineTransition(
          input.lastEffectiveRuleId ?? null,
          new Date(input.lastTransitionAtIso),
          instant,
          input.timeZone,
          baseRate,
          rules,
          config,
        );
        return { data: result };
      }

      const resolution = resolveAllocationAt(instant, input.timeZone, baseRate, rules, config);
      return { data: { resolution, debounce: null } };
    });
  }
}
