import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { getEnv } from '@isp/config';
import { addHours } from '@isp/domain';
import {
  TENANT_PERMISSION_CODES,
  diffPermissions,
  getRoleTemplate,
  intersect,
  missingFromCeiling,
  resolveTemplatePermissions,
} from '@isp/rbac';
import { hashPassword, randomToken, sha256Hex } from '@isp/auth';
import { writeAudit } from '@isp/audit';
import { enqueueEvent } from '@isp/queue';
import type { MembershipStatus, Prisma } from '@isp/database';
import { AppError, Errors } from '../common/errors';
import type { AuthContext } from '../common/auth-context';
import { decodeCursor, listQuerySchema, paged } from '../common/pagination';
import { isUniqueViolation } from '../common/prisma-errors';
import { parseWith } from '../common/zod';
import { DatabaseService } from '../database/database.module';
import { RbacService } from '../rbac/rbac.service';

export const inviteStaffSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  name: z.string().trim().min(1, 'Name is required.').max(100),
  password: z.string().min(10, 'Use at least 10 characters.').max(200).optional(),
  branchId: z.string().uuid().nullable().optional(),
  roleTemplateCode: z.string().min(1).max(50).nullable().optional(),
  permissions: z.array(z.string().min(1).max(100)).max(200).optional(),
});

export const updateStaffSchema = z
  .object({
    roleTemplateCode: z.string().min(1).max(50).nullable().optional(),
    permissions: z.array(z.string().min(1).max(100)).max(200).optional(),
  })
  .refine(
    (v) => v.roleTemplateCode !== undefined || v.permissions !== undefined,
    'Provide a role template or permissions to update.',
  );

export const disableStaffSchema = z.object({
  reassignToMembershipId: z.string().uuid('Provide a valid membership ID to reassign reports to.').optional(),
});

interface GrantRequest {
  roleTemplateCode?: string | null;
  permissions?: string[];
}

export interface ResolvedGrant {
  templateCode: string | null;
  granted: string[];
  /** Template permissions that were dropped because the ceiling does not include them. */
  clamped: string[];
}

const knownTenantPermissions = new Set<string>(TENANT_PERMISSION_CODES);

/**
 * Turns a request ("use this template" and/or "grant exactly these permissions")
 * into a concrete granted set that can never exceed `ceiling`.
 */
export function resolveGrant(
  input: GrantRequest,
  ceiling: Set<string>,
  fallbackTemplateCode: string | null,
): ResolvedGrant {
  let templateCode = input.roleTemplateCode !== undefined ? input.roleTemplateCode : fallbackTemplateCode;
  if (templateCode !== null && templateCode !== undefined) {
    if (!getRoleTemplate(templateCode)) {
      throw Errors.badRequest('UNKNOWN_ROLE_TEMPLATE', `Unknown role template: ${templateCode}`);
    }
  } else {
    templateCode = null;
  }

  if (input.permissions !== undefined) {
    const unknown = [...new Set(input.permissions.filter((p) => !knownTenantPermissions.has(p)))];
    if (unknown.length > 0) {
      throw new AppError(400, 'UNKNOWN_PERMISSION', 'One or more permission codes are not recognised.', { unknown });
    }
    const exceeding = missingFromCeiling(input.permissions, ceiling);
    if (exceeding.length > 0) {
      throw new AppError(
        403,
        'PERMISSION_EXCEEDS_PARENT',
        'You cannot grant permissions that you or the parent role do not have.',
        { exceeding: exceeding.sort() },
      );
    }
    return { templateCode, granted: [...new Set(input.permissions)].sort(), clamped: [] };
  }

  if (templateCode) {
    const template = getRoleTemplate(templateCode)!;
    const templatePermissions = resolveTemplatePermissions(template);
    const allowed = new Set(ceiling);
    return {
      templateCode,
      granted: templatePermissions.filter((p) => allowed.has(p)).sort(),
      clamped: templatePermissions.filter((p) => !allowed.has(p)).sort(),
    };
  }

  throw Errors.badRequest('NOTHING_TO_GRANT', 'Choose a role template or select permissions.');
}

@Injectable()
export class StaffService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rbac: RbacService,
  ) {}

  /** Loads the actor's own membership row (branch scope is needed even though the token carries it). */
  private async actorMembership(auth: AuthContext) {
    const actor = await this.db.admin.userMembership.findFirst({
      where: { id: auth.membershipId!, tenantId: auth.tenantId! },
      select: { id: true, branchId: true, status: true },
    });
    if (!actor || actor.status !== 'ACTIVE')
      throw Errors.forbidden('MEMBERSHIP_INACTIVE', 'Your access to this ISP is not active.');
    return actor;
  }

  private async shape(
    m: {
      id: string;
      userId: string;
      branchId: string | null;
      parentMembershipId: string | null;
      roleTemplateCode: string | null;
      status: MembershipStatus;
      createdAt: Date;
      user: { email: string; name: string; status: string };
      branch: { id: string; name: string; code: string } | null;
      permissions: { permissionCode: string }[];
    },
    tenantId: string,
  ) {
    const { effective } = await this.rbac.effectiveFor(m.id, tenantId);
    return {
      membershipId: m.id,
      userId: m.userId,
      email: m.user.email,
      name: m.user.name,
      userStatus: m.user.status,
      roleTemplateCode: m.roleTemplateCode,
      status: m.status,
      branch: m.branch ? { id: m.branch.id, name: m.branch.name, code: m.branch.code } : null,
      reportsToMembershipId: m.parentMembershipId,
      grantedPermissions: m.permissions.map((p) => p.permissionCode).sort(),
      permissions: [...effective].sort(),
      createdAt: m.createdAt.toISOString(),
    };
  }

  async list(auth: AuthContext, rawQuery: unknown) {
    const query = parseWith(listQuerySchema, rawQuery ?? {});
    const cursorId = query.cursor ? decodeCursor(query.cursor) : null;
    const where: Prisma.UserMembershipWhereInput = {
      tenantId: auth.tenantId!,
      ...(auth.branchId ? { branchId: auth.branchId } : {}),
    };
    const rows = await this.db.withTenant(auth.tenantId!, async (tx) => {
      if (cursorId) {
        const anchor = await tx.userMembership.findFirst({ where: { ...where, id: cursorId }, select: { id: true } });
        if (!anchor)
          throw Errors.badRequest('INVALID_CURSOR', 'The page cursor is not valid. Start from the first page.');
      }
      return tx.userMembership.findMany({
        where,
        include: {
          user: { select: { email: true, name: true, status: true } },
          branch: { select: { id: true, name: true, code: true } },
          permissions: { select: { permissionCode: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
    });
    const shaped = [];
    for (const row of rows) shaped.push(await this.shape(row, auth.tenantId!));
    return paged(
      shaped.map((s) => ({ ...s, id: s.membershipId })),
      query.limit,
    );
  }

  async invite(auth: AuthContext, raw: z.infer<typeof inviteStaffSchema>) {
    const env = getEnv();
    const actor = await this.actorMembership(auth);
    const ceiling = auth.currentPermissions;

    if (raw.roleTemplateCode === undefined && raw.permissions === undefined) {
      throw Errors.badRequest('NOTHING_TO_GRANT', 'Choose a role template or select permissions.');
    }
    const grant = resolveGrant({ roleTemplateCode: raw.roleTemplateCode, permissions: raw.permissions }, ceiling, null);
    if (grant.granted.length === 0) {
      throw Errors.badRequest(
        'EMPTY_PERMISSIONS',
        'At least one permission is required. Your own role may be limited.',
      );
    }

    if (raw.email === auth.email) {
      throw Errors.conflict('ALREADY_MEMBER', 'You already belong to this workspace.');
    }

    // Branch scope: a branch-scoped inviter can only place people in their own branch.
    let branchId: string | null = null;
    if (actor.branchId) {
      if (raw.branchId && raw.branchId !== actor.branchId) {
        throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only add staff to your own branch.');
      }
      branchId = actor.branchId;
    } else if (raw.branchId) {
      const branch = await this.db.admin.branch.findFirst({
        where: { id: raw.branchId, tenantId: auth.tenantId! },
        select: { id: true, status: true },
      });
      if (!branch || branch.status !== 'ACTIVE') {
        throw Errors.badRequest('BRANCH_NOT_FOUND', 'That branch does not exist in this workspace.');
      }
      branchId = branch.id;
    }

    const now = new Date();
    const directMode = Boolean(raw.password);
    const passwordHash = raw.password ? await hashPassword(raw.password) : null;
    const inviteToken = directMode ? null : randomToken(32);
    const tokenHash = inviteToken ? sha256Hex(inviteToken) : null;
    const expiresAt = inviteToken ? addHours(now, env.INVITATION_TTL_HOURS) : null;

    let outcome: {
      membershipId: string;
      userId: string;
      email: string;
      name: string;
      alreadyRegistered: boolean;
      activatedDirectly: boolean;
    };
    try {
      outcome = await this.db.admin.$transaction(async (tx) => {
        const existingUser = await tx.user.findUnique({ where: { email: raw.email } });
        if (existingUser && existingUser.status === 'DISABLED') {
          throw Errors.conflict('USER_DISABLED', 'That email belongs to a disabled account.');
        }
        if (existingUser) {
          const existingMembership = await tx.userMembership.findFirst({
            where: { tenantId: auth.tenantId!, userId: existingUser.id },
            select: { id: true },
          });
          if (existingMembership) {
            throw Errors.conflict('ALREADY_MEMBER', 'This email already belongs to your ISP workspace.');
          }
        }
        const alreadyRegistered = existingUser?.status === 'ACTIVE';
        const activateImmediately = directMode || alreadyRegistered;

        let user = existingUser;
        if (!user) {
          user = await tx.user.create({
            data: {
              email: raw.email,
              name: raw.name,
              status: directMode ? 'ACTIVE' : 'INVITED',
              ...(passwordHash ? { passwordHash } : {}),
            },
          });
        } else if (directMode && !alreadyRegistered && passwordHash) {
          throw Errors.conflict(
            'USER_INVITED_EXISTS',
            'An invited account with that email already exists. Leave password blank to send a workspace invite instead.',
          );
        }

        const membership = await tx.userMembership.create({
          data: {
            tenantId: auth.tenantId!,
            userId: user.id,
            branchId,
            parentMembershipId: actor.id,
            roleTemplateCode: grant.templateCode,
            status: activateImmediately ? 'ACTIVE' : 'INVITED',
            createdByUserId: auth.userId,
          },
        });
        await tx.membershipPermission.createMany({
          data: grant.granted.map((permissionCode) => ({
            tenantId: auth.tenantId!,
            membershipId: membership.id,
            permissionCode,
          })),
        });
        if (!directMode && tokenHash && expiresAt) {
          await tx.invitation.create({
            data: {
              tenantId: auth.tenantId!,
              membershipId: membership.id,
              email: raw.email,
              tokenHash,
              expiresAt,
              createdByUserId: auth.userId,
            },
          });
        }

        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: directMode ? 'staff.created_direct' : 'staff.invited',
          resourceType: 'membership',
          resourceId: membership.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            email: raw.email,
            name: raw.name,
            branchId,
            roleTemplateCode: grant.templateCode,
            grantedPermissions: grant.granted,
            clampedPermissions: grant.clamped,
            parentMembershipId: actor.id,
            activationMode: directMode ? 'direct_password' : 'invite_link',
          },
        });
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'membership',
          aggregateId: membership.id,
          type: directMode ? 'staff.created' : 'staff.invited',
          correlationId: auth.requestId,
          payload: { membershipId: membership.id, email: raw.email, branchId, roleTemplateCode: grant.templateCode },
        });

        return {
          membershipId: membership.id,
          userId: user.id,
          email: user.email,
          name: user.name,
          alreadyRegistered,
          activatedDirectly: activateImmediately,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('ALREADY_MEMBER', 'This email already belongs to your ISP workspace.');
      }
      throw error;
    }

    return {
      data: {
        membershipId: outcome.membershipId,
        userId: outcome.userId,
        email: outcome.email,
        name: outcome.name,
        status: outcome.activatedDirectly ? ('ACTIVE' as const) : ('INVITED' as const),
        branchId,
        roleTemplateCode: grant.templateCode,
        grantedPermissions: grant.granted,
        clampedPermissions: grant.clamped,
        alreadyRegistered: outcome.alreadyRegistered,
        inviteUrl:
          inviteToken && env.EXPOSE_INVITE_TOKEN
            ? `${env.APP_URL.replace(/\/$/, '')}/accept-invite?token=${inviteToken}`
            : null,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
      },
    };
  }

  async update(auth: AuthContext, membershipId: string, input: z.infer<typeof updateStaffSchema>) {
    const target = await this.db.admin.userMembership.findFirst({
      where: { id: membershipId, tenantId: auth.tenantId! },
      include: { permissions: { select: { permissionCode: true } } },
    });
    if (!target) throw Errors.notFound('STAFF_NOT_FOUND', 'Staff member not found.');
    if (target.id === auth.membershipId) {
      throw Errors.forbidden('SELF_EDIT_FORBIDDEN', 'You cannot change your own access. Ask your manager.');
    }
    if (target.status === 'DISABLED') {
      throw Errors.conflict('STAFF_DISABLED', 'This staff member is disabled and can no longer be edited.');
    }

    const chain = await this.rbac.loadChain(membershipId, auth.tenantId!);
    if (auth.membershipId && !this.rbac.isAncestor(chain, auth.membershipId, membershipId)) {
      throw Errors.forbidden('NOT_YOUR_TEAM', 'You can only change access for staff who report to you.');
    }

    const parentCeiling = await this.rbac.parentCeiling(membershipId, auth.tenantId!);
    const ceiling =
      parentCeiling === 'ALL' ? auth.currentPermissions : intersect(parentCeiling, auth.currentPermissions);

    const grant = resolveGrant(
      { roleTemplateCode: input.roleTemplateCode, permissions: input.permissions },
      ceiling,
      target.roleTemplateCode,
    );
    if (grant.granted.length === 0) {
      throw Errors.badRequest(
        'EMPTY_PERMISSIONS',
        'A staff member must keep at least one permission. Disable the account instead.',
      );
    }

    const before = target.permissions.map((p) => p.permissionCode).sort();
    const diff = diffPermissions(before, grant.granted);

    await this.db.admin.$transaction(async (tx) => {
      await tx.userMembership.update({
        where: { id: target.id },
        data: { roleTemplateCode: grant.templateCode },
      });
      await tx.membershipPermission.deleteMany({ where: { membershipId: target.id } });
      await tx.membershipPermission.createMany({
        data: grant.granted.map((permissionCode) => ({
          tenantId: auth.tenantId!,
          membershipId: target.id,
          permissionCode,
        })),
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'staff.permissions_updated',
        resourceType: 'membership',
        resourceId: target.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before,
          after: grant.granted,
          added: diff.added,
          removed: diff.removed,
          roleTemplateCode: grant.templateCode,
          clampedPermissions: grant.clamped,
          reloginRequired: diff.added.length > 0,
        },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'membership',
        aggregateId: target.id,
        type: 'staff.updated',
        correlationId: auth.requestId,
        payload: { membershipId: target.id, added: diff.added, removed: diff.removed },
      });
      if (diff.added.length > 0) {
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'membership',
          aggregateId: target.id,
          type: 'rbac.relogin_required',
          correlationId: auth.requestId,
          payload: {
            membershipId: target.id,
            added: diff.added,
            notice: 'Permission updated — ask user to relogin',
          },
        });
      }
    });

    const { effective } = await this.rbac.effectiveFor(target.id, auth.tenantId!);
    return {
      data: {
        membershipId: target.id,
        roleTemplateCode: grant.templateCode,
        grantedPermissions: grant.granted,
        permissions: [...effective].sort(),
        added: diff.added,
        removed: diff.removed,
        reloginRequired: diff.added.length > 0,
        clampedPermissions: grant.clamped,
        message:
          diff.added.length > 0
            ? 'Permission updated — ask user to relogin to activate the new permissions.'
            : 'Permissions updated. Removed permissions take effect immediately.',
      },
    };
  }

  async resendInvite(auth: AuthContext, membershipId: string) {
    const env = getEnv();
    const target = await this.db.admin.userMembership.findFirst({
      where: { id: membershipId, tenantId: auth.tenantId! },
      include: { user: { select: { email: true } } },
    });
    if (!target) throw Errors.notFound('STAFF_NOT_FOUND', 'Staff member not found.');
    if (target.status !== 'INVITED') {
      throw Errors.conflict('ALREADY_ACTIVE', 'Only pending invitations can be resent.');
    }
    const chain = await this.rbac.loadChain(membershipId, auth.tenantId!);
    if (auth.membershipId && !this.rbac.isAncestor(chain, auth.membershipId, membershipId)) {
      throw Errors.forbidden('NOT_YOUR_TEAM', 'You can only resend invitations for staff who report to you.');
    }

    const now = new Date();
    const inviteToken = randomToken(32);
    const tokenHash = sha256Hex(inviteToken);
    const expiresAt = addHours(now, env.INVITATION_TTL_HOURS);

    await this.db.admin.$transaction(async (tx) => {
      await tx.invitation.updateMany({
        where: { membershipId: target.id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.invitation.create({
        data: {
          tenantId: auth.tenantId!,
          membershipId: target.id,
          email: target.user.email,
          tokenHash,
          expiresAt,
          createdByUserId: auth.userId,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'staff.invite_resent',
        resourceType: 'membership',
        resourceId: target.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { email: target.user.email, expiresAt: expiresAt.toISOString() },
      });
    });

    return {
      data: {
        membershipId: target.id,
        email: target.user.email,
        inviteUrl: env.EXPOSE_INVITE_TOKEN
          ? `${env.APP_URL.replace(/\/$/, '')}/accept-invite?token=${inviteToken}`
          : null,
        expiresAt: expiresAt.toISOString(),
      },
    };
  }

  async disable(auth: AuthContext, membershipId: string, reassignToMembershipId?: string) {
    const target = await this.db.admin.userMembership.findFirst({
      where: { id: membershipId, tenantId: auth.tenantId! },
      include: { user: { select: { email: true } } },
    });
    if (!target) throw Errors.notFound('STAFF_NOT_FOUND', 'Staff member not found.');
    if (target.parentMembershipId === null) {
      throw Errors.forbidden('CANNOT_DISABLE_OWNER', 'The ISP Owner account cannot be disabled here.');
    }
    if (target.id === auth.membershipId) {
      throw Errors.forbidden('SELF_EDIT_FORBIDDEN', 'You cannot disable your own access.');
    }
    const chain = await this.rbac.loadChain(membershipId, auth.tenantId!);
    if (auth.membershipId && !this.rbac.isAncestor(chain, auth.membershipId, membershipId)) {
      throw Errors.forbidden('NOT_YOUR_TEAM', 'You can only disable staff who report to you.');
    }
    if (target.status === 'DISABLED') {
      return {
        data: { membershipId: target.id, status: 'DISABLED' as const, alreadyDisabled: true, reassignedCount: 0 },
      };
    }

    if (reassignToMembershipId) {
      if (reassignToMembershipId === target.id) {
        throw Errors.badRequest('INVALID_REASSIGN_TARGET', 'Cannot reassign reports to the member being disabled.');
      }
      const successor = await this.db.admin.userMembership.findFirst({
        where: { id: reassignToMembershipId, tenantId: auth.tenantId!, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!successor) {
        throw Errors.badRequest('INVALID_REASSIGN_TARGET', 'Reassignment target must be an active member in this ISP.');
      }
      const successorChain = await this.rbac.loadChain(reassignToMembershipId, auth.tenantId!);
      if (this.rbac.isAncestor(successorChain, target.id, reassignToMembershipId)) {
        throw Errors.badRequest(
          'INVALID_REASSIGN_TARGET',
          'Cannot reassign reports to someone who reports to the member being disabled.',
        );
      }
    }

    const now = new Date();
    const { reassigned: reassignedCount, affectedDescendantsCount } = await this.db.admin.$transaction(async (tx) => {
      let reassigned = 0;
      let frozen = 0;
      if (reassignToMembershipId) {
        const res = await tx.userMembership.updateMany({
          where: { tenantId: auth.tenantId!, parentMembershipId: target.id },
          data: { parentMembershipId: reassignToMembershipId },
        });
        reassigned = res.count;
      } else {
        frozen = await tx.userMembership.count({
          where: { tenantId: auth.tenantId!, parentMembershipId: target.id, status: { not: 'DISABLED' } },
        });
      }
      await tx.userMembership.update({ where: { id: target.id }, data: { status: 'DISABLED' } });
      await tx.session.updateMany({
        where: { membershipId: target.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.invitation.updateMany({
        where: { membershipId: target.id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'staff.disabled',
        resourceType: 'membership',
        resourceId: target.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          email: target.user.email,
          previousStatus: target.status,
          reassignToMembershipId: reassignToMembershipId ?? null,
          reassignedChildrenCount: reassigned,
          affectedDescendantsCount: frozen,
        },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'membership',
        aggregateId: target.id,
        type: 'staff.disabled',
        correlationId: auth.requestId,
        payload: { membershipId: target.id, reassignedChildrenCount: reassigned, affectedDescendantsCount: frozen },
      });
      return { reassigned, affectedDescendantsCount: frozen };
    });

    return {
      data: {
        membershipId: target.id,
        status: 'DISABLED' as const,
        alreadyDisabled: false,
        affectedDescendantsCount,
        reassignedCount,
      },
    };
  }
}
