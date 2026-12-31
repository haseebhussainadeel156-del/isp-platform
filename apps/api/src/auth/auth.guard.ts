import { timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { getEnv } from '@isp/config';
import { verifySessionToken, type SessionTokenPayload } from '@isp/auth';
import { ALL_PERMISSION_CODES, TENANT_PERMISSION_CODES } from '@isp/rbac';
import { writeAudit } from '@isp/audit';
import { DatabaseService } from '../database/database.module';
import { RbacService } from '../rbac/rbac.service';
import type { AuthContext } from '../common/auth-context';
import { IS_PUBLIC_KEY, PERMISSION_KEY, PLATFORM_ONLY_KEY, clientIp, userAgentOf } from '../common/decorators';
import { AppError, Errors } from '../common/errors';

function extractToken(req: Request): { token: string; source: 'bearer' | 'cookie' } | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token ? { token, source: 'bearer' } : null;
  }
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const cookie = cookies?.isp_session;
  return typeof cookie === 'string' && cookie.length > 0 ? { token: cookie, source: 'cookie' } : null;
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function csrfValid(req: Request): boolean {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const cookieCsrf = cookies?.isp_csrf;
  const headerCsrf = req.headers['x-csrf-token'];
  const headerVal = Array.isArray(headerCsrf) ? headerCsrf[0] : headerCsrf;
  if (typeof cookieCsrf !== 'string' || !cookieCsrf || typeof headerVal !== 'string' || !headerVal) {
    return false;
  }
  const a = Buffer.from(cookieCsrf);
  const b = Buffer.from(headerVal);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Single authentication + authorization gate for every request.
 *
 * 1. Verify the signed token and that its session row is still live.
 * 2. Recompute effective permissions from the database on EVERY request.
 *    - Lost permission  -> 403 FORBIDDEN immediately (no relogin needed).
 *    - Gained permission not yet in the token snapshot -> 403 PERMISSION_RELOGIN_REQUIRED.
 * 3. Enforce Platform-Only routes and tenant permissions.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly rbac: RbacService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handler = context.getHandler();
    const klass = context.getClass();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, klass]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const env = getEnv();
    const extracted = extractToken(req);
    if (!extracted) throw Errors.unauthorised();
    if (extracted.source === 'cookie' && STATE_CHANGING_METHODS.has(req.method.toUpperCase()) && !csrfValid(req)) {
      throw Errors.forbidden('CSRF_INVALID', 'Missing or invalid CSRF token. Please refresh and try again.');
    }

    const payload: SessionTokenPayload | null = verifySessionToken(extracted.token, env.JWT_SECRET);
    if (!payload) throw Errors.unauthorised('SESSION_INVALID', 'Your session is not valid. Please log in again.');

    const session = await this.db.admin.session.findFirst({
      where: { id: payload.sid },
      include: { user: true },
    });
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now || session.userId !== payload.sub) {
      throw Errors.unauthorised('SESSION_EXPIRED', 'Your session has ended. Please log in again.');
    }
    const user = session.user;
    if (user.status !== 'ACTIVE') {
      throw Errors.unauthorised('ACCOUNT_DISABLED', 'This account is not active.');
    }

    const ip = clientIp(req);
    const userAgent = userAgentOf(req);
    let auth: AuthContext;

    if (payload.po) {
      if (!user.isPlatformOwner) {
        throw Errors.unauthorised('SESSION_INVALID', 'Your session is not valid. Please log in again.');
      }
      if (payload.sw) {
        if (!payload.tid || session.tenantId !== payload.tid) {
          throw Errors.unauthorised('SESSION_INVALID', 'Your session is not valid. Please log in again.');
        }
        const tenant = await this.db.admin.tenant.findFirst({
          where: { id: payload.tid },
          select: { id: true, status: true },
        });
        if (!tenant || tenant.status !== 'ACTIVE') {
          throw Errors.forbidden('TENANT_SUSPENDED', 'This ISP workspace is not active.');
        }
        auth = {
          userId: user.id,
          email: user.email,
          name: user.name,
          sessionId: session.id,
          isPlatformOwner: true,
          isSwitchedPlatformContext: true,
          tenantId: tenant.id,
          membershipId: null,
          branchId: null,
          tokenPermissions: new Set(session.permissions),
          currentPermissions: new Set(TENANT_PERMISSION_CODES),
          ip,
          userAgent,
          requestId: req.requestId,
        };
      } else {
        if (session.tenantId !== null) {
          throw Errors.unauthorised('SESSION_INVALID', 'Your session is not valid. Please log in again.');
        }
        auth = {
          userId: user.id,
          email: user.email,
          name: user.name,
          sessionId: session.id,
          isPlatformOwner: true,
          isSwitchedPlatformContext: false,
          tenantId: null,
          membershipId: null,
          branchId: null,
          tokenPermissions: new Set(session.permissions),
          currentPermissions: new Set(ALL_PERMISSION_CODES),
          ip,
          userAgent,
          requestId: req.requestId,
        };
      }
    } else {
      if (!payload.tid || !payload.mid || payload.po) {
        throw Errors.unauthorised('SESSION_INVALID', 'Your session is not valid. Please log in again.');
      }
      const membership = await this.db.admin.userMembership.findFirst({
        where: { id: payload.mid, tenantId: payload.tid, userId: user.id },
        include: { tenant: { select: { status: true } } },
      });
      if (!membership || membership.status !== 'ACTIVE') {
        await this.safeAudit(req, {
          tenantId: payload.tid,
          actorUserId: user.id,
          actorMembershipId: payload.mid,
          action: 'authorization.denied',
          reason: 'membership_not_active',
          requiredPermission: null,
        });
        throw new AppError(
          403,
          'MEMBERSHIP_INACTIVE',
          'Your access to this ISP is not active. Contact your administrator.',
        );
      }
      if (membership.tenant.status !== 'ACTIVE') {
        await this.safeAudit(req, {
          tenantId: payload.tid,
          actorUserId: user.id,
          actorMembershipId: payload.mid,
          action: 'authorization.denied',
          reason: 'tenant_suspended',
          requiredPermission: null,
        });
        throw Errors.forbidden('TENANT_SUSPENDED', 'This ISP workspace is currently suspended.');
      }
      const { effective } = await this.rbac.effectiveFor(membership.id, membership.tenantId);

      // Resolve partner scope (own partner + all descendants) if login is linked to a Partner.
      let partnerId: string | null = null;
      let partnerScopeIds: string[] | null = null;
      const linkedPartner = await this.db.admin.partner.findFirst({
        where: { tenantId: membership.tenantId, membershipId: membership.id },
        select: { id: true },
      });
      if (linkedPartner) {
        partnerId = linkedPartner.id;
        const allPartners = await this.db.admin.partner.findMany({
          where: { tenantId: membership.tenantId },
          select: { id: true, parentPartnerId: true },
        });
        const childrenByParent = new Map<string, string[]>();
        for (const pt of allPartners) {
          if (!pt.parentPartnerId) continue;
          const list = childrenByParent.get(pt.parentPartnerId) ?? [];
          list.push(pt.id);
          childrenByParent.set(pt.parentPartnerId, list);
        }
        const scopeSet = new Set<string>([linkedPartner.id]);
        const queue = [linkedPartner.id];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const childId of childrenByParent.get(cur) ?? []) {
            if (!scopeSet.has(childId)) {
              scopeSet.add(childId);
              queue.push(childId);
            }
          }
        }
        partnerScopeIds = Array.from(scopeSet);
      }

      auth = {
        userId: user.id,
        email: user.email,
        name: user.name,
        sessionId: session.id,
        isPlatformOwner: false,
        isSwitchedPlatformContext: false,
        tenantId: membership.tenantId,
        membershipId: membership.id,
        branchId: membership.branchId,
        partnerId,
        partnerScopeIds,
        tokenPermissions: new Set(session.permissions),
        currentPermissions: effective,
        ip,
        userAgent,
        requestId: req.requestId,
      };
    }
    req.auth = auth;

    const platformOnly = this.reflector.getAllAndOverride<boolean>(PLATFORM_ONLY_KEY, [handler, klass]);
    if (platformOnly) {
      if (!auth.isPlatformOwner) {
        await this.safeAudit(req, {
          action: 'authorization.denied',
          reason: 'platform_only',
          requiredPermission: null,
        });
        throw Errors.forbidden('PLATFORM_ONLY', 'This area is reserved for the platform owner.');
      }
      return true;
    }

    const permission = this.reflector.getAllAndOverride<string>(PERMISSION_KEY, [handler, klass]);
    if (!permission) return true;

    if (auth.isPlatformOwner && !auth.isSwitchedPlatformContext) {
      await this.safeAudit(req, {
        action: 'authorization.denied',
        reason: 'tenant_context_required',
        requiredPermission: permission,
      });
      throw Errors.forbidden(
        'TENANT_CONTEXT_REQUIRED',
        'Switch into an ISP workspace to use this feature. Platform-level access does not open ISP books.',
      );
    }

    if (!auth.currentPermissions.has(permission)) {
      await this.safeAudit(req, {
        action: 'authorization.denied',
        reason: 'permission_missing',
        requiredPermission: permission,
      });
      throw Errors.forbidden('FORBIDDEN', "You don't have permission to do that.");
    }

    if (!auth.tokenPermissions.has(permission)) {
      await this.safeAudit(req, {
        action: 'authorization.denied',
        reason: 'relogin_required',
        requiredPermission: permission,
      });
      throw new AppError(
        403,
        'PERMISSION_RELOGIN_REQUIRED',
        'Your permissions changed. Please log out and log back in to continue.',
      );
    }

    return true;
  }

  private async safeAudit(
    req: Request,
    input: {
      tenantId?: string | null;
      actorUserId?: string;
      actorMembershipId?: string;
      action: string;
      reason: string;
      requiredPermission: string | null;
    },
  ): Promise<void> {
    const auth = req.auth;
    try {
      await writeAudit(this.db.admin, {
        tenantId: input.tenantId !== undefined ? input.tenantId : (auth?.tenantId ?? null),
        actorType: auth?.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: input.actorUserId ?? auth?.userId ?? null,
        actorMembershipId: input.actorMembershipId ?? auth?.membershipId ?? null,
        action: input.action,
        outcome: 'DENIED',
        resourceType: 'route',
        resourceId: `${req.method} ${req.baseUrl}${req.path}`.slice(0, 200),
        ip: clientIp(req),
        userAgent: userAgentOf(req),
        correlationId: req.requestId,
        metadata: { reason: input.reason, requiredPermission: input.requiredPermission },
      });
    } catch (err) {
      // Audit failure must never turn a 403 into a 500, but must never be silently invisible.
      this.logger.warn(`Failed to write denied-authorization audit event: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
