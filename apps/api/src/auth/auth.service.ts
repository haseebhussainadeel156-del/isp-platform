import { Injectable } from '@nestjs/common';
import { getEnv } from '@isp/config';
import { ALL_PERMISSION_CODES } from '@isp/rbac';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  randomToken,
  sha256Hex,
  signSessionToken,
  totpUri,
  verifyPassword,
  verifyTotp,
  createTotpSecret,
} from '@isp/auth';
import { writeAudit } from '@isp/audit';
import { enqueueEvent } from '@isp/queue';
import { AppError, Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';
import { RbacService } from '../rbac/rbac.service';

export interface LoginInput {
  email: string;
  password: string;
  tenantSlug?: string;
  totp?: string;
  recoveryCode?: string;
}

export interface AcceptInviteInput {
  token: string;
  password: string;
  name?: string;
}

export interface SessionResult {
  token: string;
  csrfToken: string;
  expiresAt: Date;
  data: {
    user: { id: string; email: string; name: string; isPlatformOwner: boolean; mfaEnabled: boolean };
    context: {
      isPlatformOwner: boolean;
      tenantId: string | null;
      tenantName: string | null;
      tenantSlug: string | null;
      membershipId: string | null;
      branchId: string | null;
      roleTemplateCode: string | null;
    };
    permissions: string[];
    expiresAt: string;
  };
}

const MFA_ISSUER = 'ISP CRM Platform';

let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  if (!dummyHashPromise) dummyHashPromise = hashPassword('timing-equalisation-dummy-password');
  return dummyHashPromise;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rbac: RbacService,
  ) {}

  async login(input: LoginInput, ip: string, userAgent: string, requestId: string): Promise<SessionResult> {
    const env = getEnv();
    const email = input.email.trim().toLowerCase();
    const user = await this.db.admin.user.findUnique({ where: { email } });

    let passwordOk = false;
    if (user && user.status === 'ACTIVE') {
      passwordOk = await verifyPassword(user.passwordHash, input.password);
    } else {
      // Spend comparable time so attackers cannot tell "unknown email" from "wrong password".
      await verifyPassword(await dummyHash(), input.password);
    }

    if (!user || !passwordOk) {
      await writeAudit(this.db.admin, {
        tenantId: null,
        actorType: 'SYSTEM',
        action: 'auth.login',
        outcome: 'DENIED',
        ip,
        userAgent,
        correlationId: requestId,
        metadata: { email, reason: !user ? 'unknown_account' : 'bad_password' },
      });
      throw Errors.unauthorised('INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }

    if (user.mfaEnabled) {
      let mfaMethod: 'totp' | 'recovery_code' | null = null;
      if (input.totp) {
        const secret = user.mfaSecret ? decryptSecret(user.mfaSecret, env.ENCRYPTION_KEY) : null;
        if (!secret || !verifyTotp(secret, input.totp)) {
          await writeAudit(this.db.admin, {
            tenantId: null,
            actorType: 'SYSTEM',
            action: 'auth.login',
            outcome: 'DENIED',
            ip,
            userAgent,
            correlationId: requestId,
            metadata: { email, reason: 'bad_totp' },
          });
          throw Errors.unauthorised('INVALID_MFA_CODE', 'That authenticator code is not valid.');
        }
        mfaMethod = 'totp';
      } else if (input.recoveryCode) {
        const codeHash = hashRecoveryCode(input.recoveryCode);
        const consumed = await this.db.admin.mfaRecoveryCode.updateMany({
          where: { userId: user.id, codeHash, usedAt: null },
          data: { usedAt: new Date() },
        });
        if (consumed.count !== 1) {
          await writeAudit(this.db.admin, {
            tenantId: null,
            actorType: 'SYSTEM',
            action: 'auth.login',
            outcome: 'DENIED',
            ip,
            userAgent,
            correlationId: requestId,
            metadata: { email, reason: 'invalid_or_replayed_recovery_code' },
          });
          throw Errors.unauthorised('INVALID_RECOVERY_CODE', 'That recovery code is invalid or has already been used.');
        }
        mfaMethod = 'recovery_code';
        await writeAudit(this.db.admin, {
          tenantId: null,
          actorType: 'USER',
          actorUserId: user.id,
          action: 'auth.mfa_recovery_code_used',
          outcome: 'SUCCESS',
          ip,
          userAgent,
          correlationId: requestId,
        });
      } else {
        throw Errors.unauthorised('MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app.');
      }
      void mfaMethod;
    }

    // ---- Resolve the active context exactly once, from validated membership ----
    let tenantId: string | null = null;
    let membershipId: string | null = null;
    let branchId: string | null = null;
    let roleTemplateCode: string | null = null;
    let tenantName: string | null = null;
    let tenantSlug: string | null = null;
    let permissions: string[];

    const selected = input.tenantSlug ? await this.findMembershipForSlug(user.id, input.tenantSlug) : null;

    if (input.tenantSlug && !selected) {
      await this.auditLoginDenied(user.id, null, ip, userAgent, requestId, 'no_tenant_access');
      throw Errors.forbidden('NO_TENANT_ACCESS', 'You do not have access to that ISP workspace.');
    }

    if (selected) {
      if (selected.tenant.status !== 'ACTIVE') {
        await this.auditLoginDenied(user.id, selected.tenantId, ip, userAgent, requestId, 'tenant_suspended');
        throw Errors.forbidden('TENANT_SUSPENDED', 'This ISP workspace is currently suspended.');
      }
      const { effective } = await this.rbac.effectiveFor(selected.id, selected.tenantId);
      tenantId = selected.tenantId;
      membershipId = selected.id;
      branchId = selected.branchId;
      roleTemplateCode = selected.roleTemplateCode;
      tenantName = selected.tenant.name;
      tenantSlug = selected.tenant.slug;
      permissions = [...effective].sort();
    } else if (user.isPlatformOwner) {
      permissions = [...ALL_PERMISSION_CODES].sort();
    } else {
      const memberships = await this.db.admin.userMembership.findMany({
        where: { userId: user.id, status: 'ACTIVE' },
        include: { tenant: true },
        orderBy: { createdAt: 'asc' },
      });
      if (memberships.length === 0) {
        await this.auditLoginDenied(user.id, null, ip, userAgent, requestId, 'no_membership');
        throw Errors.forbidden('NO_TENANT_ACCESS', 'Your account is not linked to an active ISP workspace yet.');
      }
      if (memberships.length > 1) {
        throw new AppError(
          409,
          'TENANT_SELECTION_REQUIRED',
          'You belong to more than one ISP workspace. Enter the workspace slug to continue.',
          { tenants: memberships.map((m) => ({ slug: m.tenant.slug, name: m.tenant.name })) },
        );
      }
      const membership = memberships[0];
      if (membership.tenant.status !== 'ACTIVE') {
        await this.auditLoginDenied(user.id, membership.tenantId, ip, userAgent, requestId, 'tenant_suspended');
        throw Errors.forbidden('TENANT_SUSPENDED', 'This ISP workspace is currently suspended.');
      }
      const { effective } = await this.rbac.effectiveFor(membership.id, membership.tenantId);
      tenantId = membership.tenantId;
      membershipId = membership.id;
      branchId = membership.branchId;
      roleTemplateCode = membership.roleTemplateCode;
      tenantName = membership.tenant.name;
      tenantSlug = membership.tenant.slug;
      permissions = [...effective].sort();
    }

    const isPlatformSession = !selected && user.isPlatformOwner;
    const ttlSeconds = env.SESSION_TTL_MINUTES * 60;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    const session = await this.db.admin.session.create({
      data: {
        userId: user.id,
        tenantId,
        membershipId,
        branchId,
        permissions,
        expiresAt,
        ip,
        userAgent,
      },
    });

    const token = signSessionToken(
      {
        sub: user.id,
        sid: session.id,
        tid: tenantId,
        mid: membershipId,
        bid: branchId,
        po: isPlatformSession,
      },
      env.JWT_SECRET,
      ttlSeconds,
    );

    await this.db.admin.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await writeAudit(this.db.admin, {
      tenantId,
      actorType: isPlatformSession ? 'PLATFORM_OWNER' : 'USER',
      actorUserId: user.id,
      actorMembershipId: membershipId,
      action: 'auth.login',
      outcome: 'SUCCESS',
      ip,
      userAgent,
      correlationId: requestId,
      metadata: { platformSession: isPlatformSession, mfa: user.mfaEnabled, tenantSlug },
    });

    return {
      token,
      csrfToken: randomToken(24),
      expiresAt,
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isPlatformOwner: user.isPlatformOwner,
          mfaEnabled: user.mfaEnabled,
        },
        context: {
          isPlatformOwner: isPlatformSession,
          tenantId,
          tenantName,
          tenantSlug,
          membershipId,
          branchId,
          roleTemplateCode,
        },
        permissions,
        expiresAt: expiresAt.toISOString(),
      },
    };
  }

  private async findMembershipForSlug(userId: string, slug: string) {
    return this.db.admin.userMembership.findFirst({
      where: {
        userId,
        status: 'ACTIVE',
        tenant: { slug: slug.trim().toLowerCase() },
      },
      include: { tenant: true },
    });
  }

  private async auditLoginDenied(
    userId: string,
    tenantId: string | null,
    ip: string,
    userAgent: string,
    requestId: string,
    reason: string,
  ): Promise<void> {
    await writeAudit(this.db.admin, {
      tenantId,
      actorType: 'USER',
      actorUserId: userId,
      action: 'auth.login',
      outcome: 'DENIED',
      ip,
      userAgent,
      correlationId: requestId,
      metadata: { reason },
    });
  }

  async logout(
    sessionId: string,
    auth: { userId: string; tenantId: string | null; membershipId: string | null; isPlatformOwner: boolean },
    ip: string,
    userAgent: string,
    requestId: string,
  ): Promise<void> {
    await this.db.admin.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await writeAudit(this.db.admin, {
      tenantId: auth.tenantId,
      actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
      actorUserId: auth.userId,
      actorMembershipId: auth.membershipId,
      action: 'auth.logout',
      outcome: 'SUCCESS',
      ip,
      userAgent,
      correlationId: requestId,
    });
  }

  async me(auth: {
    userId: string;
    tenantId: string | null;
    membershipId: string | null;
    branchId: string | null;
    partnerId?: string | null;
    isPlatformOwner: boolean;
    isSwitchedPlatformContext?: boolean;
    tokenPermissions: Set<string>;
    currentPermissions: Set<string>;
  }) {
    const user = await this.db.admin.user.findUniqueOrThrow({ where: { id: auth.userId } });
    let context: {
      isPlatformOwner: boolean;
      isSwitchedPlatformContext: boolean;
      tenantId: string | null;
      tenantName: string | null;
      tenantSlug: string | null;
      membershipId: string | null;
      branchId: string | null;
      partnerId: string | null;
      roleTemplateCode: string | null;
    } = {
      isPlatformOwner: auth.isPlatformOwner,
      isSwitchedPlatformContext: auth.isSwitchedPlatformContext === true,
      tenantId: auth.tenantId,
      tenantName: null,
      tenantSlug: null,
      membershipId: auth.membershipId,
      branchId: auth.branchId,
      partnerId: auth.partnerId ?? null,
      roleTemplateCode: null,
    };
    if (auth.membershipId && auth.tenantId) {
      const membership = await this.db.admin.userMembership.findFirst({
        where: { id: auth.membershipId, tenantId: auth.tenantId },
        include: { tenant: true },
      });
      if (membership) {
        context = {
          ...context,
          tenantName: membership.tenant.name,
          tenantSlug: membership.tenant.slug,
          branchId: membership.branchId,
          roleTemplateCode: membership.roleTemplateCode,
        };
      }
    } else if (auth.tenantId) {
      const tenant = await this.db.admin.tenant.findUnique({
        where: { id: auth.tenantId },
        select: { name: true, slug: true },
      });
      if (tenant) {
        context = { ...context, tenantName: tenant.name, tenantSlug: tenant.slug };
      }
    }
    const current = [...auth.currentPermissions].sort();
    const gained = current.filter((p) => !auth.tokenPermissions.has(p));
    const lost = [...auth.tokenPermissions].filter((p) => !auth.currentPermissions.has(p));

    return {
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isPlatformOwner: user.isPlatformOwner,
          mfaEnabled: user.mfaEnabled,
        },
        context,
        permissions: current,
        pendingRelogin: gained.length > 0,
        gainedPermissions: gained,
        lostPermissions: lost,
      },
    };
  }

  async acceptInvite(input: AcceptInviteInput, ip: string, userAgent: string, requestId: string) {
    const tokenHash = sha256Hex(input.token);
    const invitation = await this.db.admin.invitation.findUnique({
      where: { tokenHash },
      include: { tenant: true, membership: { include: { user: true } } },
    });
    const now = new Date();
    if (!invitation || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= now) {
      throw Errors.badRequest(
        'INVITE_INVALID',
        'This invitation link is invalid or has expired. Ask your administrator for a new one.',
      );
    }
    if (invitation.tenant.status !== 'ACTIVE') {
      throw Errors.badRequest('TENANT_SUSPENDED', 'This ISP workspace is currently suspended.');
    }
    if (invitation.membership.status === 'DISABLED') {
      throw Errors.badRequest('INVITE_REVOKED', 'This invitation is no longer active.');
    }
    const user = invitation.membership.user;
    if (user.status === 'DISABLED') {
      throw Errors.badRequest('ACCOUNT_DISABLED', 'This account has been disabled.');
    }

    const alreadyActive = user.status === 'ACTIVE';
    const passwordHash = alreadyActive ? null : await hashPassword(input.password);

    try {
      await this.db.admin.$transaction(async (tx) => {
        // Only an invited (password-less) account gets its password set here.
        // An existing active account accepting a second workspace invite never has its password changed.
        if (!alreadyActive && passwordHash) {
          await tx.user.update({
            where: { id: user.id },
            data: {
              passwordHash,
              status: 'ACTIVE',
              ...(input.name ? { name: input.name } : {}),
            },
          });
        }
        await tx.userMembership.update({
          where: { id: invitation.membershipId },
          data: { status: 'ACTIVE' },
        });
        await tx.invitation.update({
          where: { id: invitation.id },
          data: { acceptedAt: now },
        });
        await writeAudit(tx, {
          tenantId: invitation.tenantId,
          actorType: 'USER',
          actorUserId: user.id,
          actorMembershipId: invitation.membershipId,
          action: 'staff.invite_accepted',
          resourceType: 'membership',
          resourceId: invitation.membershipId,
          outcome: 'SUCCESS',
          ip,
          userAgent,
          correlationId: requestId,
          metadata: { email: user.email, alreadyActive },
        });
        await enqueueEvent(tx, {
          tenantId: invitation.tenantId,
          aggregateType: 'membership',
          aggregateId: invitation.membershipId,
          type: 'staff.invite_accepted',
          correlationId: requestId,
          payload: { membershipId: invitation.membershipId, userId: user.id },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('INVITE_ALREADY_USED', 'This invitation has already been used.');
      }
      throw error;
    }

    const requireMfaSetting = await this.db.admin.setting.findUnique({
      where: { tenantId_key: { tenantId: invitation.tenantId, key: 'org.require_mfa' } },
      select: { value: true },
    });
    const mfaRequired = requireMfaSetting?.value === true && !user.mfaEnabled;

    return {
      data: {
        email: user.email,
        tenantSlug: invitation.tenant.slug,
        alreadyActive,
        mfaRequired,
        message: alreadyActive
          ? 'You already have an account. Log in with your existing password to open this workspace.'
          : mfaRequired
            ? 'Account created. Log in and complete two-factor authentication setup.'
            : 'Account created. You can now log in.',
      },
    };
  }

  async listSessions(auth: { userId: string; sessionId: string }) {
    const now = new Date();
    const sessions = await this.db.admin.session.findMany({
      where: { userId: auth.userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        ip: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    return {
      data: sessions.map((s) => ({
        id: s.id,
        tenantId: s.tenantId,
        branchId: s.branchId,
        ip: s.ip,
        userAgent: s.userAgent,
        current: s.id === auth.sessionId,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
      })),
    };
  }

  async revokeSession(
    auth: {
      userId: string;
      tenantId: string | null;
      membershipId: string | null;
      isPlatformOwner: boolean;
      ip: string;
      userAgent: string;
      requestId: string;
    },
    targetSessionId: string,
  ) {
    const updated = await this.db.admin.session.updateMany({
      where: { id: targetSessionId, userId: auth.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (updated.count === 0) {
      throw Errors.notFound('SESSION_NOT_FOUND', 'Active session not found.');
    }
    await writeAudit(this.db.admin, {
      tenantId: auth.tenantId,
      actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
      actorUserId: auth.userId,
      actorMembershipId: auth.membershipId,
      action: 'auth.session_revoked',
      resourceType: 'session',
      resourceId: targetSessionId,
      ip: auth.ip,
      userAgent: auth.userAgent,
      correlationId: auth.requestId,
    });
    return { data: { revoked: true, sessionId: targetSessionId } };
  }

  async revokeOtherSessions(auth: {
    userId: string;
    sessionId: string;
    tenantId: string | null;
    membershipId: string | null;
    isPlatformOwner: boolean;
    ip: string;
    userAgent: string;
    requestId: string;
  }) {
    const result = await this.db.admin.session.updateMany({
      where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await writeAudit(this.db.admin, {
      tenantId: auth.tenantId,
      actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
      actorUserId: auth.userId,
      actorMembershipId: auth.membershipId,
      action: 'auth.other_sessions_revoked',
      ip: auth.ip,
      userAgent: auth.userAgent,
      correlationId: auth.requestId,
      metadata: { revokedCount: result.count },
    });
    return { data: { revokedCount: result.count } };
  }

  async requestPasswordReset(rawEmail: string, ip: string, userAgent: string, requestId: string) {
    const env = getEnv();
    const email = rawEmail.trim().toLowerCase();
    const user = await this.db.admin.user.findUnique({ where: { email } });

    if (user && user.status === 'ACTIVE') {
      const now = new Date();
      const token = randomToken(32);
      const tokenHash = sha256Hex(token);
      const expiresAt = new Date(now.getTime() + env.PASSWORD_RESET_TTL_MINUTES * 60_000);

      await this.db.admin.$transaction(async (tx) => {
        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: now },
        });
        const record = await tx.passwordResetToken.create({
          data: { userId: user.id, tokenHash, expiresAt },
        });
        await writeAudit(tx, {
          tenantId: null,
          actorType: 'SYSTEM',
          actorUserId: user.id,
          action: 'auth.password_reset_requested',
          resourceType: 'password_reset_token',
          resourceId: record.id,
          ip,
          userAgent,
          correlationId: requestId,
          metadata: { expiresAt: expiresAt.toISOString() },
        });
        await enqueueEvent(tx, {
          tenantId: null,
          aggregateType: 'user',
          aggregateId: user.id,
          type: 'auth.password_reset_requested',
          correlationId: requestId,
          payload: {
            userId: user.id,
            email: user.email,
            expiresAt: expiresAt.toISOString(),
            // Never log/expose in HTTP response; notification worker delivers via email channel.
            resetUrl: `${env.APP_URL.replace(/\/$/, '')}/reset-password?token=${token}`,
          },
        });
      });
    } else {
      await writeAudit(this.db.admin, {
        tenantId: null,
        actorType: 'SYSTEM',
        action: 'auth.password_reset_requested',
        outcome: 'DENIED',
        ip,
        userAgent,
        correlationId: requestId,
        metadata: { reason: 'unknown_or_inactive_account' },
      });
    }

    // Identical generic response regardless of whether the email exists (prevents enumeration).
    return {
      data: {
        message: 'If an active account exists for that email, a password reset link has been sent.',
      },
    };
  }

  async confirmPasswordReset(token: string, newPassword: string, ip: string, userAgent: string, requestId: string) {
    const tokenHash = sha256Hex(token);
    const now = new Date();
    const record = await this.db.admin.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!record || record.usedAt || record.expiresAt <= now || record.user.status !== 'ACTIVE') {
      await writeAudit(this.db.admin, {
        tenantId: null,
        actorType: 'SYSTEM',
        action: 'auth.password_reset_completed',
        outcome: 'DENIED',
        ip,
        userAgent,
        correlationId: requestId,
        metadata: { reason: 'invalid_or_expired_token' },
      });
      throw Errors.badRequest('RESET_TOKEN_INVALID', 'This password reset link is invalid or has expired.');
    }

    const passwordHash = await hashPassword(newPassword);
    await this.db.admin.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw Errors.badRequest('RESET_TOKEN_INVALID', 'This password reset link has already been used.');
      }
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.session.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now } });
      await writeAudit(tx, {
        tenantId: null,
        actorType: 'USER',
        actorUserId: record.userId,
        action: 'auth.password_reset_completed',
        resourceType: 'user',
        resourceId: record.userId,
        ip,
        userAgent,
        correlationId: requestId,
      });
      await enqueueEvent(tx, {
        tenantId: null,
        aggregateType: 'user',
        aggregateId: record.userId,
        type: 'auth.password_reset_completed',
        correlationId: requestId,
        payload: { userId: record.userId, email: record.user.email },
      });
    });

    return {
      data: {
        message: 'Password updated. All active sessions have been signed out; please log in with your new password.',
      },
    };
  }

  async startMfaEnrollment(
    auth: {
      userId: string;
      tenantId: string | null;
      membershipId: string | null;
      isPlatformOwner: boolean;
      email: string;
    },
    requestId: string,
  ) {
    const env = getEnv();
    const user = await this.db.admin.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.mfaEnabled)
      throw Errors.conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already turned on.');
    const secret = createTotpSecret();
    const encrypted = encryptSecret(secret, env.ENCRYPTION_KEY);
    await this.db.admin.user.update({ where: { id: auth.userId }, data: { mfaSecret: encrypted } });
    await writeAudit(this.db.admin, {
      tenantId: auth.tenantId,
      actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
      actorUserId: auth.userId,
      actorMembershipId: auth.membershipId,
      action: 'auth.mfa_enrollment_started',
      correlationId: requestId,
    });
    return {
      data: {
        secret,
        otpauthUri: totpUri(secret, user.email, MFA_ISSUER),
        nextStep: 'Add this secret to your authenticator app, then confirm with the 6-digit code.',
      },
    };
  }

  async confirmMfaEnrollment(
    auth: { userId: string; tenantId: string | null; membershipId: string | null; isPlatformOwner: boolean },
    code: string,
    requestId: string,
  ) {
    const env = getEnv();
    const user = await this.db.admin.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.mfaEnabled)
      throw Errors.conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already turned on.');
    if (!user.mfaSecret) throw Errors.badRequest('MFA_NOT_STARTED', 'Start two-factor setup first.');
    const secret = decryptSecret(user.mfaSecret, env.ENCRYPTION_KEY);
    if (!verifyTotp(secret, code)) {
      throw Errors.badRequest(
        'INVALID_MFA_CODE',
        'That code is not valid. Check the clock on your phone and try again.',
      );
    }
    const recoveryCodes = generateRecoveryCodes(env.RECOVERY_CODE_COUNT);
    await this.db.admin.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { mfaEnabled: true, mfaEnrolledAt: new Date() } });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((raw) => ({ userId: user.id, codeHash: hashRecoveryCode(raw) })),
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: user.id,
        actorMembershipId: auth.membershipId,
        action: 'auth.mfa_enabled',
        correlationId: requestId,
        metadata: { recoveryCodesIssued: recoveryCodes.length },
      });
    });
    return {
      data: {
        mfaEnabled: true,
        recoveryCodes,
        warning: 'Store these one-time recovery codes in a safe place. They will not be shown again.',
      },
    };
  }

  async regenerateRecoveryCodes(
    auth: {
      userId: string;
      tenantId: string | null;
      membershipId: string | null;
      isPlatformOwner: boolean;
      ip: string;
      userAgent: string;
      requestId: string;
    },
    password: string,
    totpCode?: string,
  ) {
    const env = getEnv();
    const user = await this.db.admin.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw Errors.badRequest('MFA_NOT_ENABLED', 'Enable two-factor authentication first.');
    }
    const passwordOk = await verifyPassword(user.passwordHash, password);
    if (!passwordOk) {
      throw Errors.unauthorised('INVALID_CREDENTIALS', 'Password is incorrect.');
    }
    if (totpCode) {
      const secret = decryptSecret(user.mfaSecret, env.ENCRYPTION_KEY);
      if (!verifyTotp(secret, totpCode)) {
        throw Errors.unauthorised('INVALID_MFA_CODE', 'That authenticator code is not valid.');
      }
    }

    const recoveryCodes = generateRecoveryCodes(env.RECOVERY_CODE_COUNT);
    await this.db.admin.$transaction(async (tx) => {
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((raw) => ({ userId: user.id, codeHash: hashRecoveryCode(raw) })),
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: user.id,
        actorMembershipId: auth.membershipId,
        action: 'auth.mfa_recovery_codes_regenerated',
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { recoveryCodesIssued: recoveryCodes.length },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'user',
        aggregateId: user.id,
        type: 'auth.mfa_recovery_codes_regenerated',
        correlationId: auth.requestId,
        payload: { userId: user.id, email: user.email, count: recoveryCodes.length },
      });
    });

    return {
      data: {
        recoveryCodes,
        warning: 'Previous unused recovery codes are now invalid. Store these new codes safely.',
      },
    };
  }
}
