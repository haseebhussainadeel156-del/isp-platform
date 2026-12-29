import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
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

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim() || null;
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const cookie = cookies?.isp_session;
  return typeof cookie === 'string' && cookie.length > 0 ? cookie : null;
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
    const token = extractToken(req);
    if (!token) throw Errors.unauthorised();

    const payload: SessionTokenPayload | null = verifySessionToken(token, env.JWT_SECRET);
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
      const { effective } = await this.rbac.effectiveFor(membership.id, membership.tenantId);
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
    } catch {
      // Audit failure must never turn a 403 into a 500. Auditing is best-effort here.
    }
  }
}
