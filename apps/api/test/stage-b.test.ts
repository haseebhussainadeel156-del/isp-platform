import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTotp, hashPassword, signSessionToken } from '@isp/auth';
import { getEnv } from '@isp/config';
import { PrismaClient } from '@isp/database';
import { seedDatabase } from '../../../packages/database/src/seed-core';
import { createRequire } from 'node:module';
import type { AppModule } from '../dist/app.module';
import type { configureApp } from '../dist/app.setup';
import type { LoginRateLimiter as LoginRateLimiterType } from '../dist/auth/login-rate-limiter.service';

const reqCjs = createRequire(__filename);
const { LoginRateLimiter } = reqCjs('../dist/auth/login-rate-limiter.service') as {
  LoginRateLimiter: new (...args: unknown[]) => LoginRateLimiterType;
};
const { AppModule: CjsAppModule } = reqCjs('../dist/app.module') as { AppModule: typeof AppModule };
const { configureApp: cjsConfigureApp } = reqCjs('../dist/app.setup') as { configureApp: typeof configureApp };

const runDbTests = process.env.RUN_DB_TESTS === 'true';
const describeDb = runDbTests ? describe : describe.skip;

function cookieHeader(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

function tokenFromInviteUrl(inviteUrl: string): string {
  const url = new URL(inviteUrl);
  const token = url.searchParams.get('token');
  if (!token) throw new Error(`Missing token in inviteUrl: ${inviteUrl}`);
  return token;
}

describeDb('Stage B — Identity, RBAC (C-21), Tenancy & Staff (real PostgreSQL)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let limiter: LoginRateLimiterType;

  const runId = randomUUID().slice(0, 8);
  const poEmail = `po-${runId}@platform.test`;
  const poPass = 'PlatformOwnerPass!23';

  let poCookie = '';
  let tenantA: { id: string; slug: string; branchId: string; ownerInviteUrl: string };
  let tenantB: { id: string; slug: string; branchId: string; ownerInviteUrl: string };
  let ownerACookie = '';
  let ownerBCookie = '';
  const ownerAEmail = `owner-a-${runId}@isp.test`;
  const ownerBEmail = `owner-b-${runId}@isp.test`;
  const ownerPass = 'OwnerPassword!234';

  beforeAll(async () => {
    const env = getEnv();
    admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    await seedDatabase(admin);
    await admin.user.create({
      data: {
        email: poEmail,
        name: 'Test PO',
        passwordHash: await hashPassword(poPass),
        status: 'ACTIVE',
        isPlatformOwner: true,
      },
    });

    const moduleRef = await Test.createTestingModule({ imports: [CjsAppModule] }).compile();
    app = moduleRef.createNestApplication();
    cjsConfigureApp(app);
    await app.init();
    limiter = app.get(LoginRateLimiter);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (admin) await admin.$disconnect();
  });

  it('B1: login, MFA enroll/verify, recovery-code single-use replay denial, regenerate, sessions & password reset', async () => {
    const server = app.getHttpServer();

    // Login as Platform Owner
    const loginRes = await request(server)
      .post('/v1/auth/login')
      .send({ email: poEmail, password: poPass })
      .expect(200);
    poCookie = cookieHeader(loginRes);
    expect(loginRes.body.data.context.isPlatformOwner).toBe(true);

    // /me works
    const meRes = await request(server).get('/v1/auth/me').set('Cookie', poCookie).expect(200);
    expect(meRes.body.data.user.email).toBe(poEmail);

    // Create a second session, list sessions, revoke the other session
    const login2 = await request(server).post('/v1/auth/login').send({ email: poEmail, password: poPass }).expect(200);
    const secondCookie = cookieHeader(login2);
    const listRes = await request(server).get('/v1/auth/sessions').set('Cookie', poCookie).expect(200);
    expect(listRes.body.data.length).toBeGreaterThanOrEqual(2);
    const otherSession = listRes.body.data.find((s: { current: boolean }) => !s.current);
    expect(otherSession).toBeTruthy();

    await request(server).post(`/v1/auth/sessions/${otherSession.id}/revoke`).set('Cookie', poCookie).expect(200);
    await request(server).get('/v1/auth/me').set('Cookie', secondCookie).expect(401);

    // MFA enroll + verify issues recovery codes
    const enrollRes = await request(server).post('/v1/auth/mfa/enroll').set('Cookie', poCookie).expect(200);
    const secret: string = enrollRes.body.data.secret;
    const verifyRes = await request(server)
      .post('/v1/auth/mfa/verify')
      .set('Cookie', poCookie)
      .send({ code: generateTotp(secret) })
      .expect(200);
    const recoveryCodes: string[] = verifyRes.body.data.recoveryCodes;
    expect(recoveryCodes.length).toBe(10);

    // Missing MFA denied
    await request(server).post('/v1/auth/login').send({ email: poEmail, password: poPass }).expect(401);

    // Recovery code login works ONCE, replay DENIED
    const recLogin = await request(server)
      .post('/v1/auth/login')
      .send({ email: poEmail, password: poPass, recoveryCode: recoveryCodes[0] })
      .expect(200);
    poCookie = cookieHeader(recLogin);

    await request(server)
      .post('/v1/auth/login')
      .send({ email: poEmail, password: poPass, recoveryCode: recoveryCodes[0] })
      .expect(401);

    // Regenerate recovery codes invalidates old unused codes
    const regenRes = await request(server)
      .post('/v1/auth/mfa/recovery-codes/regenerate')
      .set('Cookie', poCookie)
      .send({ password: poPass, code: generateTotp(secret) })
      .expect(200);
    const newCodes: string[] = regenRes.body.data.recoveryCodes;
    expect(newCodes.length).toBe(10);

    await request(server)
      .post('/v1/auth/login')
      .send({ email: poEmail, password: poPass, recoveryCode: recoveryCodes[1] })
      .expect(401);

    // Login with TOTP works
    const totpLogin = await request(server)
      .post('/v1/auth/login')
      .send({ email: poEmail, password: poPass, totp: generateTotp(secret) })
      .expect(200);
    poCookie = cookieHeader(totpLogin);

    // Brute-force lockout test (using isolated test key via env LOGIN_RATE_LIMIT_MAX)
    limiter.reset();
    const lockTestEmail = `lock-${runId}@test.local`;
    for (let i = 0; i < getEnv().LOGIN_RATE_LIMIT_MAX; i += 1) {
      limiter.consumeLogin('127.0.0.9', lockTestEmail);
    }
    expect(() => limiter.consumeLogin('127.0.0.9', lockTestEmail)).toThrow(/Too many login attempts/);
    limiter.reset();

    // Password reset anti-enumeration: identical response for known and unknown email
    const resetKnown = await request(server)
      .post('/v1/auth/password-reset/request')
      .send({ email: poEmail })
      .expect(200);
    const resetUnknown = await request(server)
      .post('/v1/auth/password-reset/request')
      .send({ email: `nobody-${runId}@example.test` })
      .expect(200);
    expect(resetKnown.body).toEqual(resetUnknown.body);

    // Pull reset token from outbox event (simulates email worker delivery)
    const outboxEvent = await admin.outboxEvent.findFirst({
      where: { type: 'auth.password_reset_requested' },
      orderBy: { createdAt: 'desc' },
    });
    const resetUrl = (outboxEvent?.payload as { resetUrl?: string } | null)?.resetUrl ?? '';
    const resetToken = tokenFromInviteUrl(resetUrl);

    // Confirm reset updates password and revokes active sessions
    const nextPass = 'BrandNewPass!567';
    await request(server)
      .post('/v1/auth/password-reset/confirm')
      .send({ token: resetToken, newPassword: nextPass })
      .expect(200);
    // Replay denied
    await request(server)
      .post('/v1/auth/password-reset/confirm')
      .send({ token: resetToken, newPassword: 'AnotherPass!789' })
      .expect(400);
    // Old session revoked
    await request(server).get('/v1/auth/me').set('Cookie', poCookie).expect(401);
    // Re-login with new password + TOTP
    const poRelogin = await request(server)
      .post('/v1/auth/login')
      .send({ email: poEmail, password: nextPass, totp: generateTotp(secret) })
      .expect(200);
    poCookie = cookieHeader(poRelogin);
  });

  it('B3: creates isolated tenants A & B in single transactions and performs audited PO context switch', async () => {
    const server = app.getHttpServer();
    const resA = await request(server)
      .post('/v1/tenants')
      .set('Cookie', poCookie)
      .send({
        name: `ISP Alpha ${runId}`,
        slug: `alpha-${runId}`,
        ownerEmail: ownerAEmail,
        ownerName: 'Owner Alpha',
      })
      .expect(201);
    tenantA = {
      id: resA.body.data.tenant.id,
      slug: resA.body.data.tenant.slug,
      branchId: resA.body.data.headOffice.id,
      ownerInviteUrl: resA.body.data.owner.inviteUrl,
    };

    const resB = await request(server)
      .post('/v1/tenants')
      .set('Cookie', poCookie)
      .send({
        name: `ISP Beta ${runId}`,
        slug: `beta-${runId}`,
        ownerEmail: ownerBEmail,
        ownerName: 'Owner Beta',
        ownerPassword: ownerPass,
      })
      .expect(201);
    tenantB = {
      id: resB.body.data.tenant.id,
      slug: resB.body.data.tenant.slug,
      branchId: resB.body.data.headOffice.id,
      ownerInviteUrl: resB.body.data.owner.inviteUrl ?? '',
    };
    expect(resB.body.data.owner.status).toBe('ACTIVE');

    // Unswitched PO cannot open tenant books directly
    await request(server).get('/v1/branches').set('Cookie', poCookie).expect(403);

    // Audited context switch into Tenant A -> allowed -> exit back to tenant_id NULL
    const swRes = await request(server)
      .post('/v1/platform/switch-tenant')
      .set('Cookie', poCookie)
      .send({ tenantId: tenantA.id, reason: 'Support check during onboarding' })
      .expect(200);
    const switchedCookie = cookieHeader(swRes);
    const branchesA = await request(server).get('/v1/branches').set('Cookie', switchedCookie).expect(200);
    expect(branchesA.body.data.map((b: { id: string }) => b.id)).toEqual([tenantA.branchId]);

    // Exit back to platform context
    const exitRes = await request(server).post('/v1/platform/exit-tenant').set('Cookie', switchedCookie).expect(200);
    poCookie = cookieHeader(exitRes);
    const auditEntered = await admin.auditEvent.findFirst({
      where: { tenantId: tenantA.id, action: 'platform.tenant_context_entered' },
    });
    const auditExited = await admin.auditEvent.findFirst({
      where: { tenantId: tenantA.id, action: 'platform.tenant_context_exited' },
    });
    expect(auditEntered).toBeTruthy();
    expect(auditExited).toBeTruthy();

    // Activate Owner A via accept-invite; Owner B was created directly with password (no SMTP needed!)
    await request(server)
      .post('/v1/auth/accept-invite')
      .send({ token: tokenFromInviteUrl(tenantA.ownerInviteUrl), password: ownerPass })
      .expect(200);

    ownerACookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: ownerAEmail, password: ownerPass, tenantSlug: tenantA.slug })
        .expect(200),
    );
    ownerBCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: ownerBEmail, password: ownerPass, tenantSlug: tenantB.slug })
        .expect(200),
    );
  });

  it('B2 + B4: invite -> scope -> C-21 relogin/instant-revoke -> ceiling picker -> reseller staff -> offboard', async () => {
    const server = app.getHttpServer();

    // Owner A invites a Manager (branch-scoped to tenantA head office)
    const managerEmail = `mgr-a-${runId}@isp.test`;
    const inviteMgr = await request(server)
      .post('/v1/staff/invite')
      .set('Cookie', ownerACookie)
      .send({
        email: managerEmail,
        name: 'Branch Manager',
        branchId: tenantA.branchId,
        permissions: [
          'organization.branch.read',
          'identity.user.read',
          'identity.user.invite',
          'identity.role.read',
          'system.settings.read',
        ],
      })
      .expect(201);
    const managerMembershipId: string = inviteMgr.body.data.membershipId;

    await request(server)
      .post('/v1/auth/accept-invite')
      .send({ token: tokenFromInviteUrl(inviteMgr.body.data.inviteUrl), password: ownerPass })
      .expect(200);

    let mgrCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: managerEmail, password: ownerPass, tenantSlug: tenantA.slug })
        .expect(200),
    );

    // Ceiling-aware permission list flags missing perms as non-assignable
    const permsRes = await request(server).get('/v1/permissions').set('Cookie', mgrCookie).expect(200);
    const settingsManage = permsRes.body.data.find((p: { code: string }) => p.code === 'system.settings.manage');
    expect(settingsManage.assignable).toBe(false);
    expect(settingsManage.reason).toBe('exceeds_parent_ceiling');

    // Manager CANNOT exceed parent ceiling when inviting sub-staff
    await request(server)
      .post('/v1/staff/invite')
      .set('Cookie', mgrCookie)
      .send({
        email: `bad-sub-${runId}@isp.test`,
        name: 'Escalation Attempt',
        permissions: ['system.settings.manage'],
      })
      .expect(403);

    // Manager CAN invite sub-staff inside their branch + ceiling
    const subEmail = `sub-a-${runId}@isp.test`;
    const inviteSub = await request(server)
      .post('/v1/staff/invite')
      .set('Cookie', mgrCookie)
      .send({
        email: subEmail,
        name: 'Sub Staff',
        permissions: ['organization.branch.read'],
      })
      .expect(201);
    const subMembershipId: string = inviteSub.body.data.membershipId;
    expect(inviteSub.body.data.branchId).toBe(tenantA.branchId);

    // Resend invite rotates token
    const resent = await request(server)
      .post(`/v1/staff/${subMembershipId}/resend-invite`)
      .set('Cookie', ownerACookie)
      .expect(200);
    await request(server)
      .post('/v1/auth/accept-invite')
      .send({ token: tokenFromInviteUrl(inviteSub.body.data.inviteUrl), password: ownerPass })
      .expect(400);
    await request(server)
      .post('/v1/auth/accept-invite')
      .send({ token: tokenFromInviteUrl(resent.body.data.inviteUrl), password: ownerPass })
      .expect(200);

    // C-21 GAIN test: grant system.settings.manage to Manager -> old JWT denied (RELOGIN_REQUIRED) -> relogin -> allowed
    const grantRes = await request(server)
      .patch(`/v1/staff/${managerMembershipId}`)
      .set('Cookie', ownerACookie)
      .send({
        permissions: [
          'organization.branch.read',
          'identity.user.read',
          'identity.user.invite',
          'identity.role.read',
          'system.settings.read',
          'system.settings.manage',
        ],
      })
      .expect(200);
    expect(grantRes.body.data.reloginRequired).toBe(true);

    const reloginEvent = await admin.outboxEvent.findFirst({
      where: { tenantId: tenantA.id, type: 'rbac.relogin_required', aggregateId: managerMembershipId },
    });
    expect(reloginEvent).toBeTruthy();

    const deniedGain = await request(server)
      .put('/v1/settings/tenant.currency')
      .set('Cookie', mgrCookie)
      .send({ value: 'PKR' })
      .expect(403);
    expect(deniedGain.body.error.code).toBe('PERMISSION_RELOGIN_REQUIRED');

    // Relogin activates new permission
    mgrCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: managerEmail, password: ownerPass, tenantSlug: tenantA.slug })
        .expect(200),
    );
    await request(server)
      .put('/v1/settings/tenant.currency')
      .set('Cookie', mgrCookie)
      .send({ value: 'PKR' })
      .expect(200);

    // C-21 LOSS test: revoke system.settings.manage -> old JWT IMMEDIATELY denied without relogin
    await request(server)
      .patch(`/v1/staff/${managerMembershipId}`)
      .set('Cookie', ownerACookie)
      .send({ permissions: ['organization.branch.read', 'identity.user.read', 'system.settings.read'] })
      .expect(200);

    const deniedLoss = await request(server)
      .put('/v1/settings/tenant.currency')
      .set('Cookie', mgrCookie)
      .send({ value: 'USD' })
      .expect(403);
    expect(deniedLoss.body.error.code).toBe('FORBIDDEN');

    // B4 offboard Manager while reassigning sub-staff to Owner A
    const ownerAMembership = await admin.userMembership.findFirstOrThrow({
      where: { tenantId: tenantA.id, parentMembershipId: null },
    });
    const offboard = await request(server)
      .post(`/v1/staff/${managerMembershipId}/disable`)
      .set('Cookie', ownerACookie)
      .send({ reassignToMembershipId: ownerAMembership.id })
      .expect(200);
    expect(offboard.body.data.reassignedCount).toBe(1);

    // Manager is instantly locked out, user record preserved
    await request(server).get('/v1/auth/me').set('Cookie', mgrCookie).expect(401);
    const preservedUser = await admin.user.findUnique({ where: { email: managerEmail } });
    expect(preservedUser).toBeTruthy();

    // Sub-staff still works under new parent
    const subCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: subEmail, password: ownerPass, tenantSlug: tenantA.slug })
        .expect(200),
    );
    await request(server).get('/v1/branches').set('Cookie', subCookie).expect(200);
  });

  it('B3: 25+ forged cross-tenant & privilege-escalation attempts are all denied/empty', async () => {
    const server = app.getHttpServer();
    const env = getEnv();
    const staffBList = await request(server).get('/v1/staff').set('Cookie', ownerBCookie).expect(200);
    const staffBId: string = staffBList.body.data[0].membershipId;
    const ownerAMem = await admin.userMembership.findFirstOrThrow({
      where: { tenantId: tenantA.id, parentMembershipId: null },
    });

    const forgedJwt = signSessionToken(
      {
        sub: ownerAMem.userId,
        sid: randomUUID(),
        tid: tenantB.id,
        mid: ownerAMem.id,
        bid: null,
        po: false,
        perms: ['organization.branch.read'],
      },
      env.JWT_SECRET,
      300,
    );

    const attempts: Array<{ name: string; req: request.Test; expected: number[] }> = [
      {
        name: '1. forged X-Tenant-Id on branches list',
        req: request(server).get('/v1/branches').set('Cookie', ownerACookie).set('X-Tenant-Id', tenantB.id),
        expected: [200],
      },
      {
        name: '2. get foreign branch B as owner A',
        req: request(server).get(`/v1/branches/${tenantB.branchId}`).set('Cookie', ownerACookie),
        expected: [404],
      },
      {
        name: '3. patch foreign branch B as owner A',
        req: request(server)
          .patch(`/v1/branches/${tenantB.branchId}`)
          .set('Cookie', ownerACookie)
          .send({ name: 'Hacked' }),
        expected: [404],
      },
      {
        name: '4. invite staff into foreign branch B as owner A',
        req: request(server)
          .post('/v1/staff/invite')
          .set('Cookie', ownerACookie)
          .send({ email: `x-${runId}@t.test`, name: 'X', branchId: tenantB.branchId, roleTemplateCode: 'cashier' }),
        expected: [400, 403],
      },
      {
        name: '5. patch foreign staff B as owner A',
        req: request(server)
          .patch(`/v1/staff/${staffBId}`)
          .set('Cookie', ownerACookie)
          .send({ permissions: ['organization.branch.read'] }),
        expected: [404],
      },
      {
        name: '6. disable foreign staff B as owner A',
        req: request(server).post(`/v1/staff/${staffBId}/disable`).set('Cookie', ownerACookie).send({}),
        expected: [404],
      },
      {
        name: '7. resend invite foreign staff B as owner A',
        req: request(server).post(`/v1/staff/${staffBId}/resend-invite`).set('Cookie', ownerACookie),
        expected: [404],
      },
      {
        name: '8. owner A access platform tenants list',
        req: request(server).get('/v1/tenants').set('Cookie', ownerACookie),
        expected: [403],
      },
      {
        name: '9. owner A create tenant',
        req: request(server)
          .post('/v1/tenants')
          .set('Cookie', ownerACookie)
          .send({ name: 'Rogue', slug: `rogue-${runId}`, ownerEmail: 'r@r.test', ownerName: 'R' }),
        expected: [403],
      },
      {
        name: '10. owner A platform switch-tenant',
        req: request(server)
          .post('/v1/platform/switch-tenant')
          .set('Cookie', ownerACookie)
          .send({ tenantId: tenantB.id, reason: 'unauthorized switch' }),
        expected: [403],
      },
      {
        name: '11. owner A platform audit',
        req: request(server).get('/v1/platform/audit').set('Cookie', ownerACookie),
        expected: [403],
      },
      {
        name: '12. owner A login into tenant B slug',
        req: request(server)
          .post('/v1/auth/login')
          .send({ email: ownerAEmail, password: ownerPass, tenantSlug: tenantB.slug }),
        expected: [403],
      },
      {
        name: '13. forged JWT targeting tenant B',
        req: request(server).get('/v1/branches').set('Authorization', `Bearer ${forgedJwt}`),
        expected: [401],
      },
      {
        name: '14. unauthenticated branches',
        req: request(server).get('/v1/branches'),
        expected: [401],
      },
      {
        name: '15. unauthenticated staff',
        req: request(server).get('/v1/staff'),
        expected: [401],
      },
      {
        name: '16. unauthenticated settings',
        req: request(server).get('/v1/settings'),
        expected: [401],
      },
      {
        name: '17. unauthenticated audit',
        req: request(server).get('/v1/audit'),
        expected: [401],
      },
      {
        name: '18. unauthenticated files',
        req: request(server).get('/v1/files'),
        expected: [401],
      },
      {
        name: '19. owner B get foreign branch A',
        req: request(server).get(`/v1/branches/${tenantA.branchId}`).set('Cookie', ownerBCookie),
        expected: [404],
      },
      {
        name: '20. owner B patch foreign branch A',
        req: request(server)
          .patch(`/v1/branches/${tenantA.branchId}`)
          .set('Cookie', ownerBCookie)
          .send({ name: 'Hijack' }),
        expected: [404],
      },
      {
        name: '21. owner B settings with X-Tenant-Id A',
        req: request(server).get('/v1/settings').set('Cookie', ownerBCookie).set('X-Tenant-Id', tenantA.id),
        expected: [200],
      },
      {
        name: '22. owner B audit with X-Tenant-Id A',
        req: request(server).get('/v1/audit').set('Cookie', ownerBCookie).set('X-Tenant-Id', tenantA.id),
        expected: [200],
      },
      {
        name: '23. owner B files with X-Tenant-Id A',
        req: request(server).get('/v1/files').set('Cookie', ownerBCookie).set('X-Tenant-Id', tenantA.id),
        expected: [200],
      },
      {
        name: '24. owner B platform exit-tenant',
        req: request(server).post('/v1/platform/exit-tenant').set('Cookie', ownerBCookie),
        expected: [403],
      },
      {
        name: '25. owner A revoke non-owned random session',
        req: request(server).post(`/v1/auth/sessions/${randomUUID()}/revoke`).set('Cookie', ownerACookie),
        expected: [404],
      },
      {
        name: '26. owner A download random foreign file id',
        req: request(server).get(`/v1/files/${randomUUID()}/download`).set('Cookie', ownerACookie),
        expected: [404],
      },
      {
        name: '27. owner A get foreign branch B settings',
        req: request(server).get(`/v1/settings/branch/${tenantB.branchId}`).set('Cookie', ownerACookie),
        expected: [404],
      },
      {
        name: '28. owner A put foreign branch B settings',
        req: request(server)
          .put(`/v1/settings/branch/${tenantB.branchId}/branch.timezone`)
          .set('Cookie', ownerACookie)
          .send({ value: 'UTC' }),
        expected: [404],
      },
      {
        name: '29. owner B get foreign branch A settings',
        req: request(server).get(`/v1/settings/branch/${tenantA.branchId}`).set('Cookie', ownerBCookie),
        expected: [404],
      },
      {
        name: '30. owner B put foreign branch A settings',
        req: request(server)
          .put(`/v1/settings/branch/${tenantA.branchId}/branch.locale`)
          .set('Cookie', ownerBCookie)
          .send({ value: 'en' }),
        expected: [404],
      },
      {
        name: '31. owner B list staff with X-Tenant-Id A',
        req: request(server).get('/v1/staff').set('Cookie', ownerBCookie).set('X-Tenant-Id', tenantA.id),
        expected: [200],
      },
      {
        name: '32. owner A list staff with X-Tenant-Id B',
        req: request(server).get('/v1/staff').set('Cookie', ownerACookie).set('X-Tenant-Id', tenantB.id),
        expected: [200],
      },
      {
        name: '33. owner B switch into tenant A',
        req: request(server)
          .post('/v1/platform/switch-tenant')
          .set('Cookie', ownerBCookie)
          .send({ tenantId: tenantA.id, reason: 'cross-tenant probe' }),
        expected: [403],
      },
      {
        name: '34. owner B list platform tenants',
        req: request(server).get('/v1/tenants').set('Cookie', ownerBCookie),
        expected: [403],
      },
      {
        name: '35. owner B read platform audit',
        req: request(server).get('/v1/platform/audit').set('Cookie', ownerBCookie),
        expected: [403],
      },
      {
        name: '36. owner B create tenant',
        req: request(server)
          .post('/v1/tenants')
          .set('Cookie', ownerBCookie)
          .send({ name: 'Rogue B', slug: `rogueb-${runId}`, ownerEmail: 'rb@r.test', ownerName: 'RB' }),
        expected: [403],
      },
      {
        name: '37. owner B login into tenant A slug',
        req: request(server)
          .post('/v1/auth/login')
          .send({ email: ownerBEmail, password: ownerPass, tenantSlug: tenantA.slug }),
        expected: [403],
      },
      {
        name: '38. forged Bearer token garbage',
        req: request(server).get('/v1/branches').set('Authorization', 'Bearer not-a-real-jwt'),
        expected: [401],
      },
      {
        name: '39. forged isp_session cookie garbage',
        req: request(server).get('/v1/dashboard').set('Cookie', 'isp_session=deadbeef'),
        expected: [401],
      },
      {
        name: '40. unauthenticated dashboard',
        req: request(server).get('/v1/dashboard'),
        expected: [401],
      },
      {
        name: '41. unauthenticated permissions',
        req: request(server).get('/v1/permissions'),
        expected: [401],
      },
      {
        name: '42. unauthenticated role-templates',
        req: request(server).get('/v1/role-templates'),
        expected: [401],
      },
      {
        name: '43. unauthenticated auth/me',
        req: request(server).get('/v1/auth/me'),
        expected: [401],
      },
      {
        name: '44. unauthenticated auth/sessions',
        req: request(server).get('/v1/auth/sessions'),
        expected: [401],
      },
      {
        name: '45. unauthenticated platform tenants',
        req: request(server).get('/v1/tenants'),
        expected: [401],
      },
      {
        name: '46. unauthenticated platform audit',
        req: request(server).get('/v1/platform/audit'),
        expected: [401],
      },
      {
        name: '47. unauthenticated entitlements',
        req: request(server).get('/v1/settings/entitlements'),
        expected: [401],
      },
      {
        name: '48. unauthenticated invite staff',
        req: request(server)
          .post('/v1/staff/invite')
          .send({ email: `u-${runId}@t.test`, name: 'U', roleTemplateCode: 'cashier' }),
        expected: [401],
      },
      {
        name: '49. owner A invite into foreign branch via header spoof',
        req: request(server)
          .post('/v1/staff/invite')
          .set('Cookie', ownerACookie)
          .set('X-Tenant-Id', tenantB.id)
          .send({ email: `hs-${runId}@t.test`, name: 'HS', branchId: tenantB.branchId, roleTemplateCode: 'cashier' }),
        expected: [400, 403],
      },
      {
        name: '50. owner A update tenant B entitlement via header spoof',
        req: request(server)
          .put('/v1/settings/entitlements/ftth')
          .set('Cookie', ownerACookie)
          .set('X-Tenant-Id', tenantB.id)
          .send({ value: true }),
        expected: [200],
      },
      {
        name: '51. owner B entitlements unaffected by A spoof',
        req: request(server).get('/v1/settings/entitlements').set('Cookie', ownerBCookie),
        expected: [200],
      },
      {
        name: '52. owner B revoke random foreign session',
        req: request(server).post(`/v1/auth/sessions/${randomUUID()}/revoke`).set('Cookie', ownerBCookie),
        expected: [404],
      },
    ];

    for (const attempt of attempts) {
      const res = await attempt.req;
      expect(attempt.expected, `${attempt.name} returned ${res.status}`).toContain(res.status);
      // For header-spoofed 200 responses, prove tenant B data was NEVER returned to tenant A (and vice versa).
      if (attempt.name === '1. forged X-Tenant-Id on branches list') {
        expect(res.body.data.map((b: { id: string }) => b.id)).not.toContain(tenantB.branchId);
      }
      if (attempt.name === '21. owner B settings with X-Tenant-Id A') {
        const currency = res.body.data.find((s: { key: string }) => s.key === 'tenant.currency');
        expect(currency.value).toBe('USD'); // tenant A was updated to PKR
      }
      if (attempt.name === '31. owner B list staff with X-Tenant-Id A') {
        expect(res.body.data.map((m: { email: string }) => m.email)).not.toContain(ownerAEmail);
      }
      if (attempt.name === '32. owner A list staff with X-Tenant-Id B') {
        expect(res.body.data.map((m: { email: string }) => m.email)).not.toContain(ownerBEmail);
      }
      if (attempt.name === '51. owner B entitlements unaffected by A spoof') {
        expect(res.body.data.ftth).toBe(false);
      }
    }
  });
});
