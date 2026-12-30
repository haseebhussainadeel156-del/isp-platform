import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  PLATFORM_MODULES,
  TENANT_SETTING_DEFAULTS,
  entitlementSettingKey,
  getEnv,
  resolveTenantEntitlements,
  type PlatformModule,
} from '@isp/config';
import { addHours, isValidTimeZone } from '@isp/domain';
import { hashPassword, randomToken, sha256Hex, signSessionToken } from '@isp/auth';
import { writeAudit } from '@isp/audit';
import { enqueueEvent } from '@isp/queue';
import { ALL_PERMISSION_CODES, ROOT_TEMPLATE_CODE, TENANT_PERMISSION_CODES } from '@isp/rbac';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { decodeCursor, listQuerySchema, paged } from '../common/pagination';
import { isUniqueViolation } from '../common/prisma-errors';
import { parseWith } from '../common/zod';
import { DatabaseService } from '../database/database.module';

export const updateTenantSchema = z
  .object({
    name: z.string().trim().min(2, 'Name is too short.').max(100).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  })
  .refine((v) => v.name !== undefined || v.status !== undefined, 'Provide a name or status to update.');

export const updateTenantTaxModeSchema = z.object({
  mode: z.enum(['TENANT_ONLY', 'PARTNER_OVERRIDE']),
});

export const updateEntitlementSchema = z.object({
  value: z.boolean(),
});

export const PARTNER_TAX_MODE_SETTING_KEY = 'platform.partner_tax_mode';

const listTenantsQuerySchema = listQuerySchema.extend({
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  q: z.string().trim().max(100).optional(),
});

const platformAuditQuerySchema = listQuerySchema.extend({
  tenantId: z.string().uuid().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  outcome: z.enum(['SUCCESS', 'DENIED']).optional(),
  correlationId: z.string().trim().min(1).max(120).optional(),
});

export const createTenantSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short.').max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'Use 3-40 lowercase letters, digits or hyphens.'),
  ownerEmail: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  ownerName: z.string().trim().min(1, 'Owner name is required.').max(100),
  ownerPassword: z.string().min(10, 'Use at least 10 characters.').max(200).optional(),
  branchName: z.string().trim().min(1).max(100).default('Head Office'),
  timezone: z.string().trim().refine(isValidTimeZone, 'Use a valid timezone like Asia/Karachi or UTC.').default('UTC'),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code like USD or PKR.')
    .default('USD'),
  locale: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Use a language tag like en or en-US.')
    .default('en'),
});

export type CreateTenantInput = z.infer<typeof createTenantSchema>;

interface PlatformActor {
  userId: string;
  ip: string;
  userAgent: string;
  requestId: string;
}

@Injectable()
export class TenantService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Creates a completely isolated ISP workspace:
   * tenant → head-office branch → root owner membership → invitation → default settings.
   * A root owner can never exceed the Platform Owner, so the root receives every tenant permission.
   */
  async createTenant(input: CreateTenantInput, actor: PlatformActor) {
    const env = getEnv();
    const now = new Date();
    const directMode = Boolean(input.ownerPassword);
    const passwordHash = input.ownerPassword ? await hashPassword(input.ownerPassword) : null;
    const inviteToken = directMode ? null : randomToken(32);
    const tokenHash = inviteToken ? sha256Hex(inviteToken) : null;
    const expiresAt = inviteToken ? addHours(now, env.INVITATION_TTL_HOURS) : null;

    let result: {
      tenantId: string;
      branchId: string;
      membershipId: string;
      userId: string;
      ownerWasActive: boolean;
      activatedDirectly: boolean;
    };
    try {
      result = await this.db.admin.$transaction(async (tx) => {
        const existingUser = await tx.user.findUnique({ where: { email: input.ownerEmail } });
        if (existingUser && existingUser.status === 'DISABLED') {
          throw Errors.conflict('OWNER_EMAIL_DISABLED', 'That email belongs to a disabled account.');
        }

        const ownerWasActive = existingUser?.status === 'ACTIVE';
        const activateImmediately = directMode || ownerWasActive;

        const tenant = await tx.tenant.create({ data: { name: input.name, slug: input.slug } });
        const branch = await tx.branch.create({
          data: { tenantId: tenant.id, name: input.branchName, code: 'HQ' },
        });
        let user = existingUser;
        if (!user) {
          user = await tx.user.create({
            data: {
              email: input.ownerEmail,
              name: input.ownerName,
              status: directMode ? 'ACTIVE' : 'INVITED',
              ...(passwordHash ? { passwordHash } : {}),
            },
          });
        } else if (directMode && !ownerWasActive && passwordHash) {
          throw Errors.conflict(
            'OWNER_INVITED_EXISTS',
            'An invited account with that email already exists. Leave Owner Password blank to send a workspace invite instead.',
          );
        }
        const membership = await tx.userMembership.create({
          data: {
            tenantId: tenant.id,
            userId: user.id,
            branchId: null,
            parentMembershipId: null,
            roleTemplateCode: ROOT_TEMPLATE_CODE,
            status: activateImmediately ? 'ACTIVE' : 'INVITED',
            createdByUserId: actor.userId,
          },
        });
        await tx.membershipPermission.createMany({
          data: TENANT_PERMISSION_CODES.map((permissionCode) => ({
            tenantId: tenant.id,
            membershipId: membership.id,
            permissionCode,
          })),
        });
        if (!directMode && tokenHash && expiresAt) {
          await tx.invitation.create({
            data: {
              tenantId: tenant.id,
              membershipId: membership.id,
              email: input.ownerEmail,
              tokenHash,
              expiresAt,
              createdByUserId: actor.userId,
            },
          });
        }
        await tx.setting.createMany({
          data: [
            { tenantId: tenant.id, key: 'tenant.timezone', value: input.timezone },
            { tenantId: tenant.id, key: 'tenant.currency', value: input.currency },
            { tenantId: tenant.id, key: 'tenant.locale', value: input.locale },
            { tenantId: tenant.id, key: 'org.require_mfa', value: TENANT_SETTING_DEFAULTS['org.require_mfa'] },
          ],
        });

        await writeAudit(tx, {
          tenantId: tenant.id,
          actorType: 'PLATFORM_OWNER',
          actorUserId: actor.userId,
          action: 'tenant.created',
          resourceType: 'tenant',
          resourceId: tenant.id,
          ip: actor.ip,
          userAgent: actor.userAgent,
          correlationId: actor.requestId,
          metadata: {
            name: tenant.name,
            slug: tenant.slug,
            headOfficeBranchId: branch.id,
            ownerEmail: input.ownerEmail,
            ownerMembershipId: membership.id,
            ownerActivationMode: directMode ? 'direct_password' : 'invite_link',
            timezone: input.timezone,
            currency: input.currency,
            locale: input.locale,
          },
        });
        await enqueueEvent(tx, {
          tenantId: tenant.id,
          aggregateType: 'tenant',
          aggregateId: tenant.id,
          type: 'tenant.created',
          correlationId: actor.requestId,
          payload: {
            tenantId: tenant.id,
            slug: tenant.slug,
            headOfficeBranchId: branch.id,
            ownerMembershipId: membership.id,
          },
        });

        return {
          tenantId: tenant.id,
          branchId: branch.id,
          membershipId: membership.id,
          userId: user.id,
          ownerWasActive,
          activatedDirectly: activateImmediately,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('SLUG_TAKEN', 'That workspace slug is already in use. Choose another.');
      }
      throw error;
    }

    return {
      data: {
        tenant: { id: result.tenantId, name: input.name, slug: input.slug, status: 'ACTIVE' },
        headOffice: { id: result.branchId, name: input.branchName, code: 'HQ' },
        owner: {
          email: input.ownerEmail,
          name: input.ownerName,
          status: result.activatedDirectly ? ('ACTIVE' as const) : ('INVITED' as const),
          alreadyRegistered: result.ownerWasActive,
          inviteUrl:
            inviteToken && env.EXPOSE_INVITE_TOKEN
              ? `${env.APP_URL.replace(/\/$/, '')}/accept-invite?token=${inviteToken}`
              : null,
          expiresAt: expiresAt ? expiresAt.toISOString() : null,
        },
        settings: { timezone: input.timezone, currency: input.currency, locale: input.locale },
      },
    };
  }

  async platformOverview() {
    const since24h = new Date(Date.now() - 86_400_000);
    const [
      totalTenants,
      activeTenants,
      suspendedTenants,
      totalBranches,
      totalStaff,
      totalSubscribers,
      activeSubscribers,
      franchises,
      dealers,
      subDealers,
      audit24h,
      denied24h,
    ] = await Promise.all([
      this.db.admin.tenant.count(),
      this.db.admin.tenant.count({ where: { status: 'ACTIVE' } }),
      this.db.admin.tenant.count({ where: { status: 'SUSPENDED' } }),
      this.db.admin.branch.count(),
      this.db.admin.user.count({ where: { isPlatformOwner: false } }),
      this.db.admin.subscriber.count(),
      this.db.admin.subscriber.count({ where: { status: 'ACTIVE' } }),
      this.db.admin.partner.count({ where: { tier: 'FRANCHISE' } }),
      this.db.admin.partner.count({ where: { tier: 'DEALER' } }),
      this.db.admin.partner.count({ where: { tier: 'SUB_DEALER' } }),
      this.db.admin.auditEvent.count({ where: { createdAt: { gte: since24h } } }),
      this.db.admin.auditEvent.count({ where: { createdAt: { gte: since24h }, outcome: 'DENIED' } }),
    ]);
    return {
      data: {
        tenants: { total: totalTenants, active: activeTenants, suspended: suspendedTenants },
        branches: totalBranches,
        staff: totalStaff,
        subscribers: { total: totalSubscribers, active: activeSubscribers },
        partners: { total: franchises + dealers + subDealers, franchises, dealers, subDealers },
        audit24h: { total: audit24h, denied: denied24h },
      },
    };
  }

  async listTenants(rawQuery: unknown) {
    const query = parseWith(listTenantsQuerySchema, rawQuery ?? {});
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' as const } },
              { slug: { contains: query.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const rows = await this.db.admin.tenant.findMany({
      where,
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: decodeCursor(query.cursor) }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        _count: { select: { branches: true, memberships: true, subscribers: true, partners: true } },
        memberships: {
          where: { parentMembershipId: null },
          orderBy: { createdAt: 'asc' },
          take: 1,
          include: { user: { select: { email: true, name: true } } },
        },
        settings: {
          where: { key: PARTNER_TAX_MODE_SETTING_KEY },
          select: { value: true },
        },
      },
    });
    const page = paged(
      rows.map((t) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        status: t.status,
        taxMode: t.settings[0]?.value === 'PARTNER_OVERRIDE' ? 'PARTNER_OVERRIDE' : 'TENANT_ONLY',
        createdAt: t.createdAt,
        branchCount: t._count.branches,
        staffCount: t._count.memberships,
        subscriberCount: t._count.subscribers,
        partnerCount: t._count.partners,
        owner: t.memberships[0] ? { email: t.memberships[0].user.email, name: t.memberships[0].user.name } : null,
      })),
      query.limit,
    );
    return page;
  }

  async getTenant(id: string) {
    const t = await this.db.admin.tenant.findUnique({
      where: { id },
      include: {
        _count: { select: { branches: true, memberships: true } },
        memberships: {
          where: { parentMembershipId: null },
          orderBy: { createdAt: 'asc' },
          take: 1,
          include: { user: { select: { email: true, name: true } } },
        },
      },
    });
    if (!t) throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
    return {
      data: {
        id: t.id,
        name: t.name,
        slug: t.slug,
        status: t.status,
        createdAt: t.createdAt,
        branchCount: t._count.branches,
        staffCount: t._count.memberships,
        owner: t.memberships[0] ? { email: t.memberships[0].user.email, name: t.memberships[0].user.name } : null,
      },
    };
  }

  async updateTenant(id: string, input: z.infer<typeof updateTenantSchema>, actor: PlatformActor) {
    return this.db.admin.$transaction(async (tx) => {
      const before = await tx.tenant.findUnique({ where: { id } });
      if (!before) throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
      const updated = await tx.tenant.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
      if (input.status === 'SUSPENDED' && before.status !== 'SUSPENDED') {
        await tx.session.updateMany({
          where: { tenantId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await writeAudit(tx, {
        tenantId: id,
        actorType: 'PLATFORM_OWNER',
        actorUserId: actor.userId,
        action:
          input.status === 'SUSPENDED' && before.status !== 'SUSPENDED'
            ? 'tenant.suspended'
            : input.status === 'ACTIVE' && before.status !== 'ACTIVE'
              ? 'tenant.reactivated'
              : 'tenant.updated',
        resourceType: 'tenant',
        resourceId: id,
        ip: actor.ip,
        userAgent: actor.userAgent,
        correlationId: actor.requestId,
        metadata: {
          before: { name: before.name, status: before.status },
          after: { name: updated.name, status: updated.status },
        },
      });
      return {
        data: {
          id: updated.id,
          name: updated.name,
          slug: updated.slug,
          status: updated.status,
          createdAt: updated.createdAt,
        },
      };
    });
  }

  async getTenantTaxMode(id: string) {
    const tenant = await this.db.admin.tenant.findUnique({ where: { id }, select: { id: true } });
    if (!tenant) throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
    const row = await this.db.admin.setting.findUnique({
      where: { tenantId_key: { tenantId: id, key: PARTNER_TAX_MODE_SETTING_KEY } },
    });
    const mode = row?.value === 'PARTNER_OVERRIDE' ? 'PARTNER_OVERRIDE' : 'TENANT_ONLY';
    return { data: { tenantId: id, mode } };
  }

  async setTenantTaxMode(id: string, mode: 'TENANT_ONLY' | 'PARTNER_OVERRIDE', actor: PlatformActor) {
    return this.db.admin.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id }, select: { id: true, slug: true } });
      if (!tenant) throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
      const existing = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: id, key: PARTNER_TAX_MODE_SETTING_KEY } },
      });
      await tx.setting.upsert({
        where: { tenantId_key: { tenantId: id, key: PARTNER_TAX_MODE_SETTING_KEY } },
        create: { tenantId: id, key: PARTNER_TAX_MODE_SETTING_KEY, value: mode, updatedByUserId: actor.userId },
        update: { value: mode, updatedByUserId: actor.userId },
      });
      await writeAudit(tx, {
        tenantId: id,
        actorType: 'PLATFORM_OWNER',
        actorUserId: actor.userId,
        action: 'platform.partner_tax_mode_updated',
        resourceType: 'setting',
        resourceId: `${id}:${PARTNER_TAX_MODE_SETTING_KEY}`,
        ip: actor.ip,
        userAgent: actor.userAgent,
        correlationId: actor.requestId,
        metadata: { before: existing?.value ?? 'TENANT_ONLY', after: mode },
      });
      return { data: { tenantId: id, mode } };
    });
  }

  async getTenantEntitlements(id: string) {
    const tenant = await this.db.admin.tenant.findUnique({ where: { id }, select: { id: true } });
    if (!tenant) throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
    const keys = PLATFORM_MODULES.map((m) => entitlementSettingKey(m));
    const rows = await this.db.admin.setting.findMany({ where: { tenantId: id, key: { in: keys } } });
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    return { data: resolveTenantEntitlements(stored) };
  }

  async setTenantEntitlement(id: string, moduleName: string, enabled: boolean, actor: PlatformActor) {
    if (!PLATFORM_MODULES.includes(moduleName as PlatformModule)) {
      throw Errors.notFound('UNKNOWN_MODULE', `Unknown module: ${moduleName}`);
    }
    const storageKey = entitlementSettingKey(moduleName as PlatformModule);
    return this.db.admin.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id }, select: { id: true } });
      if (!tenant) throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
      const existing = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: id, key: storageKey } },
      });
      await tx.setting.upsert({
        where: { tenantId_key: { tenantId: id, key: storageKey } },
        create: { tenantId: id, key: storageKey, value: enabled, updatedByUserId: actor.userId },
        update: { value: enabled, updatedByUserId: actor.userId },
      });
      await writeAudit(tx, {
        tenantId: id,
        actorType: 'PLATFORM_OWNER',
        actorUserId: actor.userId,
        action: 'platform.entitlement_updated',
        resourceType: 'entitlement',
        resourceId: `${id}:${moduleName}`,
        ip: actor.ip,
        userAgent: actor.userAgent,
        correlationId: actor.requestId,
        metadata: { module: moduleName, before: existing?.value ?? null, after: enabled },
      });
      return { data: { tenantId: id, module: moduleName, enabled } };
    });
  }

  async switchTenantContext(auth: AuthContext, tenantId: string, reason: string) {
    const env = getEnv();
    const tenant = await this.db.admin.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) {
      throw Errors.notFound('TENANT_NOT_FOUND', 'ISP workspace not found.');
    }
    if (tenant.status !== 'ACTIVE') {
      throw Errors.forbidden('TENANT_SUSPENDED', 'Cannot switch into a suspended ISP workspace.');
    }

    const ttlSeconds = env.SESSION_TTL_MINUTES * 60;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const permissions = [...TENANT_PERMISSION_CODES].sort();

    const session = await this.db.admin.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { id: auth.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const created = await tx.session.create({
        data: {
          userId: auth.userId,
          tenantId: tenant.id,
          membershipId: null,
          branchId: null,
          permissions,
          expiresAt,
          ip: auth.ip,
          userAgent: auth.userAgent,
        },
      });
      await writeAudit(tx, {
        tenantId: tenant.id,
        actorType: 'PLATFORM_OWNER',
        actorUserId: auth.userId,
        action: 'platform.tenant_context_entered',
        resourceType: 'tenant',
        resourceId: tenant.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { reason, tenantSlug: tenant.slug, previousSessionId: auth.sessionId },
      });
      return created;
    });

    const token = signSessionToken(
      {
        sub: auth.userId,
        sid: session.id,
        tid: tenant.id,
        mid: null,
        bid: null,
        po: true,
        sw: true,
      },
      env.JWT_SECRET,
      ttlSeconds,
    );

    return {
      token,
      csrfToken: randomToken(24),
      expiresAt,
      data: {
        tenantId: tenant.id,
        tenantName: tenant.name,
        tenantSlug: tenant.slug,
        isSwitchedPlatformContext: true,
        reason,
        expiresAt: expiresAt.toISOString(),
      },
    };
  }

  async exitTenantContext(auth: AuthContext) {
    const env = getEnv();
    const ttlSeconds = env.SESSION_TTL_MINUTES * 60;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const permissions = [...ALL_PERMISSION_CODES].sort();

    const session = await this.db.admin.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { id: auth.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const created = await tx.session.create({
        data: {
          userId: auth.userId,
          tenantId: null,
          membershipId: null,
          branchId: null,
          permissions,
          expiresAt,
          ip: auth.ip,
          userAgent: auth.userAgent,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'PLATFORM_OWNER',
        actorUserId: auth.userId,
        action: 'platform.tenant_context_exited',
        resourceType: 'tenant',
        resourceId: auth.tenantId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { previousSessionId: auth.sessionId },
      });
      return created;
    });

    const token = signSessionToken(
      {
        sub: auth.userId,
        sid: session.id,
        tid: null,
        mid: null,
        bid: null,
        po: true,
        sw: false,
      },
      env.JWT_SECRET,
      ttlSeconds,
    );

    return {
      token,
      csrfToken: randomToken(24),
      expiresAt,
      data: {
        tenantId: null,
        isSwitchedPlatformContext: false,
        expiresAt: expiresAt.toISOString(),
      },
    };
  }

  async platformAudit(rawQuery: unknown) {
    const query = parseWith(platformAuditQuerySchema, rawQuery ?? {});
    const rows = await this.db.admin.auditEvent.findMany({
      where: {
        ...(query.tenantId ? { tenantId: query.tenantId } : {}),
        ...(query.action ? { action: query.action } : {}),
        ...(query.outcome ? { outcome: query.outcome } : {}),
        ...(query.correlationId ? { correlationId: query.correlationId } : {}),
      },
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: decodeCursor(query.cursor) }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { tenant: { select: { slug: true, name: true } } },
    });
    return paged(
      rows.map((e) => ({
        id: e.id,
        createdAt: e.createdAt,
        tenantId: e.tenantId,
        tenantSlug: e.tenant?.slug ?? null,
        actorType: e.actorType,
        actorUserId: e.actorUserId,
        action: e.action,
        resourceType: e.resourceType,
        resourceId: e.resourceId,
        outcome: e.outcome,
        correlationId: e.correlationId,
        metadata: e.metadata,
      })),
      query.limit,
    );
  }
}
