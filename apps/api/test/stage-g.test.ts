import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '@isp/auth';
import { getEnv } from '@isp/config';
import { PrismaClient } from '@isp/database';
import { seedDatabase } from '../../../packages/database/src/seed-core';
import { generateSyntheticData } from '../../../packages/testing/src/generator';
import { AppModule } from '../dist/app.module';
import { configureApp } from '../dist/app.setup';

const runDbTests = process.env.RUN_DB_TESTS === 'true';
const describeDb = runDbTests ? describe : describe.skip;

function cookieHeader(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describeDb('Stage G — Partners (Model A), Wallet Shell, Rate Chain, Search & 20k Gen (real PostgreSQL + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let ownerCookie = '';
  let otherUserCookie = '';
  let tenantSlug = '';
  let packageId = '';

  beforeAll(async () => {
    const env = getEnv();
    admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    await seedDatabase(admin);

    const poEmail = `po-g-${runId}@platform.test`;
    const poPass = 'PlatformOwnerPass!23';
    await admin.user.create({
      data: {
        email: poEmail,
        name: 'PO Stage G',
        passwordHash: await hashPassword(poPass),
        status: 'ACTIVE',
        isPlatformOwner: true,
      },
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const server = app.getHttpServer();
    const poCookie = cookieHeader(
      await request(server).post('/v1/auth/login').send({ email: poEmail, password: poPass }).expect(200),
    );
    tenantSlug = `stageg-${runId}`;
    await request(server)
      .post('/v1/tenants')
      .set('Cookie', poCookie)
      .send({
        name: `Stage G ISP ${runId}`,
        slug: tenantSlug,
        ownerEmail: `owner-g-${runId}@isp.test`,
        ownerName: 'Owner G',
        ownerPassword: 'OwnerPassword!234',
      })
      .expect(201);

    ownerCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `owner-g-${runId}@isp.test`, password: 'OwnerPassword!234', tenantSlug })
        .expect(200),
    );

    // Second staff user to verify saved-view visibility isolation
    await request(server)
      .post('/v1/staff')
      .set('Cookie', ownerCookie)
      .send({
        email: `sales-g-${runId}@isp.test`,
        name: 'Sales G',
        password: 'SalesPassword!234',
        roleTemplateCode: 'sales_agent',
      })
      .expect(201);
    otherUserCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `sales-g-${runId}@isp.test`, password: 'SalesPassword!234', tenantSlug })
        .expect(200),
    );

    // Create & publish base $15 package
    const pkg = (
      await request(server)
        .post('/v1/packages')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Wholesale 50M',
          code: `WS50-${runId}`,
          serviceType: 'FTTH',
          version: {
            downloadKbps: 50000,
            uploadKbps: 25000,
            currency: 'USD',
            standardRetailMinor: 3500,
            baseCostMinor: 1500,
          },
        })
        .expect(201)
    ).body.data;
    packageId = pkg.id;
    await request(server)
      .post(`/v1/packages/${pkg.id}/versions/${pkg.versions[0].id}/publish`)
      .set('Cookie', ownerCookie)
      .expect(200);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (admin) await admin.$disconnect();
  });

  it('G1, G2, G3: Model A one-tier-down, immutable lineage, wallet shell, $15/$18/$24/$28 rate chain', async () => {
    const server = app.getHttpServer();

    // Wrong top-level tier (DEALER directly under ISP) rejected
    await request(server)
      .post('/v1/partners')
      .set('Cookie', ownerCookie)
      .send({ name: 'Bad Dealer', code: `BD-${runId}`, tier: 'DEALER' })
      .expect(409);

    const franchise = (
      await request(server)
        .post('/v1/partners')
        .set('Cookie', ownerCookie)
        .send({ name: 'Franchise Alpha', code: `FA-${runId}`, tier: 'FRANCHISE' })
        .expect(201)
    ).body.data;

    // Skipping tier (SUB_DEALER under FRANCHISE) rejected
    await request(server)
      .post('/v1/partners')
      .set('Cookie', ownerCookie)
      .send({ name: 'Skip Sub', code: `SS-${runId}`, tier: 'SUB_DEALER', parentPartnerId: franchise.id })
      .expect(409);

    const dealer = (
      await request(server)
        .post('/v1/partners')
        .set('Cookie', ownerCookie)
        .send({ name: 'Dealer Beta', code: `DB-${runId}`, tier: 'DEALER', parentPartnerId: franchise.id })
        .expect(201)
    ).body.data;

    const subDealer = (
      await request(server)
        .post('/v1/partners')
        .set('Cookie', ownerCookie)
        .send({ name: 'Sub Gamma', code: `SG-${runId}`, tier: 'SUB_DEALER', parentPartnerId: dealer.id })
        .expect(201)
    ).body.data;

    // Direct PATCH lineage change blocked
    await request(server)
      .patch(`/v1/partners/${dealer.id}`)
      .set('Cookie', ownerCookie)
      .send({ parentPartnerId: null })
      .expect(403);

    // G2: Wallet shell renders empty cleanly
    const wallet = (
      await request(server).get(`/v1/partners/${subDealer.id}/wallet`).set('Cookie', ownerCookie).expect(200)
    ).body.data;
    expect(wallet.wallet.availableBalanceMinor).toBe('0');
    expect(wallet.wallet.pendingBalanceMinor).toBe('0');
    expect(wallet.wallet.iouBalanceMinor).toBe('0');
    expect(wallet.lines).toEqual([]);

    // G3: $15 base / $18 Franchise / $24 Dealer / $28 Sub-Dealer chain saves
    await request(server)
      .post(`/v1/partners/${franchise.id}/assignments`)
      .set('Cookie', ownerCookie)
      .send({ packageId, wholesaleMinor: 1800, resellerRetailMinor: 3000 })
      .expect(201);
    await request(server)
      .post(`/v1/partners/${dealer.id}/assignments`)
      .set('Cookie', ownerCookie)
      .send({ packageId, wholesaleMinor: 2400, resellerRetailMinor: 3200 })
      .expect(201);
    await request(server)
      .post(`/v1/partners/${subDealer.id}/assignments`)
      .set('Cookie', ownerCookie)
      .send({ packageId, wholesaleMinor: 2800, resellerRetailMinor: 3500 })
      .expect(201);

    // Entering $17 for Dealer below $18 Franchise rejected with offending link message
    const badRate = await request(server)
      .post(`/v1/partners/${dealer.id}/assignments`)
      .set('Cookie', ownerCookie)
      .send({ packageId, wholesaleMinor: 1700 })
      .expect(409);
    expect(String(badRate.body.error?.message ?? badRate.body.message)).toMatch(/Dealer Beta/);
    expect(String(badRate.body.error?.message ?? badRate.body.message)).toMatch(/Franchise Alpha/);

    // Raising Franchise to $26 above Dealer's $24 rejected
    const badParentRaise = await request(server)
      .post(`/v1/partners/${franchise.id}/assignments`)
      .set('Cookie', ownerCookie)
      .send({ packageId, wholesaleMinor: 2600 })
      .expect(409);
    expect(String(badParentRaise.body.error?.message ?? badParentRaise.body.message)).toMatch(/Dealer Beta/);

    // Admin reassignment to a new Franchise with $25 rate > Dealer $24 is blocked by pricing gate!
    const franchise2 = (
      await request(server)
        .post('/v1/partners')
        .set('Cookie', ownerCookie)
        .send({ name: 'Franchise High', code: `FH-${runId}`, tier: 'FRANCHISE' })
        .expect(201)
    ).body.data;
    await request(server)
      .post(`/v1/partners/${franchise2.id}/assignments`)
      .set('Cookie', ownerCookie)
      .send({ packageId, wholesaleMinor: 2500 })
      .expect(201);

    await request(server)
      .post(`/v1/partners/${dealer.id}/reassign-parent`)
      .set('Cookie', ownerCookie)
      .send({ newParentPartnerId: franchise2.id, reason: 'Territory move' })
      .expect(409);

    // Rate history queryable
    const history = (
      await request(server).get(`/v1/partners/${dealer.id}/assignments`).set('Cookie', ownerCookie).expect(200)
    ).body.data;
    expect(history.assignments.length).toBeGreaterThanOrEqual(1);
    expect(history.grandfatheringPolicy).toBe('GRANDFATHER_UNTIL_MIGRATION');
  });

  it('G4 & G5: saved-view scoping, 20k synthetic generator & global search < 500ms p95', async () => {
    const server = app.getHttpServer();

    // Personal view invisible to another user; shared tenant view visible
    const personal = (
      await request(server)
        .post('/v1/saved-views')
        .set('Cookie', ownerCookie)
        .send({ entityType: 'SUBSCRIBERS', name: 'Owner Secret View', scope: 'PERSONAL', filters: { q: 'Amina' } })
        .expect(201)
    ).body.data;
    const shared = (
      await request(server)
        .post('/v1/saved-views')
        .set('Cookie', ownerCookie)
        .send({ entityType: 'SUBSCRIBERS', name: 'Team Shared View', scope: 'SHARED_TENANT', filters: { q: 'Bilal' } })
        .expect(201)
    ).body.data;

    const otherViews = (
      await request(server).get('/v1/saved-views').set('Cookie', otherUserCookie).expect(200)
    ).body.data as Array<{ id: string }>;
    expect(otherViews.some((v) => v.id === personal.id)).toBe(false);
    expect(otherViews.some((v) => v.id === shared.id)).toBe(true);

    // G5: generate 20,000 synthetic subscribers into this tenant
    const gen = await generateSyntheticData(admin, {
      tenantSlug,
      branches: 2,
      franchises: 1,
      dealersPerFranchise: 1,
      subDealersPerDealer: 1,
      subscribers: 20_000,
      batchSize: 1000,
    });
    expect(gen.subscribersCreated).toBe(20_000);

    // G4 perf: measure 10 global searches on 20k subscribers -> assert p95 < 500ms
    const durations: number[] = [];
    for (const q of ['Amina', 'Bilal', 'Tariq', 'Zara', 'Omar', 'Hina', 'Salman', 'Nadia', 'Usman', 'Sana']) {
      const start = Date.now();
      const res = (
        await request(server).get(`/v1/search?q=${q}`).set('Cookie', ownerCookie).expect(200)
      ).body.data;
      durations.push(Date.now() - start);
      expect(res.subscribers.length).toBeGreaterThan(0);
    }
    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95) - 1] ?? durations[durations.length - 1];
    expect(p95).toBeLessThan(500);
  }, 180_000);
});
