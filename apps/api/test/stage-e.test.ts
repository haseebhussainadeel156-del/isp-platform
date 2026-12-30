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
import { AppModule } from '../dist/app.module';
import { configureApp } from '../dist/app.setup';

const runDbTests = process.env.RUN_DB_TESTS === 'true';
const describeDb = runDbTests ? describe : describe.skip;

function cookieHeader(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describeDb('Stage E — Catalog Foundation (real PostgreSQL + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let ownerCookie = '';
  let tenantId = '';
  let ownerMembershipId = '';

  beforeAll(async () => {
    const env = getEnv();
    admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    await seedDatabase(admin);

    const poEmail = `po-e-${runId}@platform.test`;
    const poPass = 'PlatformOwnerPass!23';
    await admin.user.create({
      data: {
        email: poEmail,
        name: 'PO Stage E',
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
    const created = await request(server)
      .post('/v1/tenants')
      .set('Cookie', poCookie)
      .send({
        name: `Stage E ISP ${runId}`,
        slug: `stagee-${runId}`,
        ownerEmail: `owner-e-${runId}@isp.test`,
        ownerName: 'Owner E',
        ownerPassword: 'OwnerPassword!234',
      })
      .expect(201);
    tenantId = created.body.data.tenant.id;

    ownerCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `owner-e-${runId}@isp.test`, password: 'OwnerPassword!234', tenantSlug: `stagee-${runId}` })
        .expect(200),
    );
    const me = await request(server).get('/v1/auth/me').set('Cookie', ownerCookie).expect(200);
    ownerMembershipId = me.body.data.context.membershipId;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (admin) await admin.$disconnect();
  });

  it('E1: builds area tree, blocks cycles and parent deletes, manages groups & staff area scopes', async () => {
    const server = app.getHttpServer();

    const region = (
      await request(server)
        .post('/v1/areas')
        .set('Cookie', ownerCookie)
        .send({ name: 'Sindh', code: `SIN-${runId}`, areaType: 'REGION' })
        .expect(201)
    ).body.data;

    const city = (
      await request(server)
        .post('/v1/areas')
        .set('Cookie', ownerCookie)
        .send({ name: 'Karachi', code: `KHI-${runId}`, areaType: 'CITY', parentId: region.id })
        .expect(201)
    ).body.data;

    const zone = (
      await request(server)
        .post('/v1/areas')
        .set('Cookie', ownerCookie)
        .send({ name: 'Clifton', code: `CLF-${runId}`, areaType: 'ZONE', parentId: city.id })
        .expect(201)
    ).body.data;

    // Cycle rejected
    await request(server)
      .patch(`/v1/areas/${region.id}`)
      .set('Cookie', ownerCookie)
      .send({ parentId: zone.id })
      .expect(409);

    // Parent delete blocked with clear message
    const delBlocked = await request(server)
      .delete(`/v1/areas/${region.id}`)
      .set('Cookie', ownerCookie)
      .expect(409);
    expect(String(delBlocked.body.error?.message ?? delBlocked.body.message)).toMatch(/child area/i);

    // Tree returns hierarchy
    const tree = (await request(server).get('/v1/areas/tree').set('Cookie', ownerCookie).expect(200)).body.data;
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].children[0].id).toBe(zone.id);

    // Operational area group
    const group = (
      await request(server)
        .post('/v1/areas/groups')
        .set('Cookie', ownerCookie)
        .send({ name: 'South Ops', code: `SOPS-${runId}`, areaIds: [zone.id] })
        .expect(201)
    ).body.data;
    expect(group.areaIds).toEqual([zone.id]);

    // Staff area scope independent of branch scope
    const scope = (
      await request(server)
        .put(`/v1/areas/staff-scopes/${ownerMembershipId}`)
        .set('Cookie', ownerCookie)
        .send({ areaIds: [zone.id] })
        .expect(200)
    ).body.data;
    expect(scope.areaIds).toEqual([zone.id]);

    // Audit trail recorded area operations
    const audits = await admin.auditEvent.findMany({
      where: { tenantId, action: { in: ['area.created', 'area_group.created', 'staff_area_scope.updated'] } },
    });
    expect(audits.length).toBeGreaterThanOrEqual(5);
  });

  it('E3 & E4: requires preview before policy publish, warns on unknown attributes, evaluates allocations', async () => {
    const server = app.getHttpServer();

    const policy = (
      await request(server)
        .post('/v1/policies')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Home 50M Policy',
          code: `POL50-${runId}`,
          spec: {
            downloadKbps: 50000,
            uploadKbps: 25000,
            vlanId: 120,
            extraAttributes: [{ attribute: 'Mystery-Vendor-Flag', value: 'yes' }],
          },
        })
        .expect(201)
    ).body.data;

    const v1 = policy.versions[0];

    // Publish without preview MUST be blocked
    const blocked = await request(server)
      .post(`/v1/policies/${policy.id}/versions/${v1.id}/publish`)
      .set('Cookie', ownerCookie)
      .expect(409);
    expect(String(blocked.body.error?.code ?? blocked.body.code)).toBe('PREVIEW_REQUIRED');

    // Run compile preview -> emits attribute AND warning
    const preview = (
      await request(server)
        .post(`/v1/policies/${policy.id}/versions/${v1.id}/preview`)
        .set('Cookie', ownerCookie)
        .send({ targetVendor: 'MIKROTIK_STUB' })
        .expect(200)
    ).body.data;
    expect(preview.wouldSend.some((a: { attribute: string }) => a.attribute === 'Mystery-Vendor-Flag')).toBe(true);
    expect(preview.warnings.some((w: { code: string }) => w.code === 'UNKNOWN_DICTIONARY_ATTRIBUTE')).toBe(true);

    // Now publish succeeds
    const pub = (
      await request(server)
        .post(`/v1/policies/${policy.id}/versions/${v1.id}/publish`)
        .set('Cookie', ownerCookie)
        .expect(200)
    ).body.data;
    expect(pub.state).toBe('PUBLISHED');

    // Published version is immutable
    await request(server)
      .patch(`/v1/policies/${policy.id}/versions/${v1.id}`)
      .set('Cookie', ownerCookie)
      .send({ spec: { downloadKbps: 99000, uploadKbps: 50000 } })
      .expect(409);

    // Allocation rules & evaluation
    await request(server)
      .post(`/v1/policies/${policy.id}/allocations`)
      .set('Cookie', ownerCookie)
      .send({
        name: 'Night Boost',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startMinute: 0,
        endMinute: 360,
        priority: 20,
        downloadKbps: 100000,
        uploadKbps: 50000,
      })
      .expect(201);

    const nightEval = (
      await request(server)
        .post(`/v1/policies/${policy.id}/allocations/evaluate`)
        .set('Cookie', ownerCookie)
        .send({ instantIso: '2026-05-04T21:00:00.000Z', timeZone: 'Asia/Karachi' }) // 02:00 PKT
        .expect(200)
    ).body.data;
    expect(nightEval.resolution.effectiveRate.downloadKbps).toBe(100000);
    expect(nightEval.resolution.source).toBe('RULE');

    const dayEval = (
      await request(server)
        .post(`/v1/policies/${policy.id}/allocations/evaluate`)
        .set('Cookie', ownerCookie)
        .send({ instantIso: '2026-05-05T07:00:00.000Z', timeZone: 'Asia/Karachi' }) // 12:00 PKT
        .expect(200)
    ).body.data;
    expect(dayEval.resolution.effectiveRate.downloadKbps).toBe(50000);
    expect(dayEval.resolution.source).toBe('BASE_FALLBACK');
  });

  it('E2 & E5: versions packages with immutable snapshots, validates formulas, enforces 3-layer pricing + floor', async () => {
    const server = app.getHttpServer();

    // Reject arbitrary JS tax formula
    await request(server)
      .post('/v1/packages')
      .set('Cookie', ownerCookie)
      .send({
        name: 'Bad Formula',
        code: `BAD-${runId}`,
        version: {
          downloadKbps: 10000,
          uploadKbps: 10000,
          standardRetailMinor: 4000,
          taxFeeRules: [
            { id: 'f1', name: 'Evil', kind: 'TAX', mode: 'FORMULA', formula: 'process.exit(1)', order: 1 },
          ],
        },
      })
      .expect(400);

    // Create valid package + publish v1
    const pkg = (
      await request(server)
        .post('/v1/packages')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Fiber 50M',
          code: `F50-${runId}`,
          serviceType: 'FTTH',
          version: {
            downloadKbps: 50000,
            uploadKbps: 25000,
            currency: 'USD',
            standardRetailMinor: 4000,
            baseCostMinor: 1500,
            taxFeeRules: [
              { id: 't1', name: 'GST', kind: 'TAX', mode: 'FORMULA', formula: 'round(subtotal * 0.15)', order: 1 },
            ],
          },
        })
        .expect(201)
    ).body.data;
    const v1Id = pkg.versions[0].id;

    await request(server)
      .post(`/v1/packages/${pkg.id}/versions/${v1Id}/publish`)
      .set('Cookie', ownerCookie)
      .expect(200);

    // Create v2 with new price & publish v2
    const v2 = (
      await request(server)
        .post(`/v1/packages/${pkg.id}/versions`)
        .set('Cookie', ownerCookie)
        .send({ standardRetailMinor: 5000, changeNotes: 'Annual rate update' })
        .expect(201)
    ).body.data;

    await request(server)
      .post(`/v1/packages/${pkg.id}/versions/${v2.id}/publish`)
      .set('Cookie', ownerCookie)
      .expect(200);

    // Pinned v1 snapshot MUST still show 4000 & cannot be mutated
    const pinnedV1 = (
      await request(server)
        .get(`/v1/packages/${pkg.id}/versions/${v1Id}`)
        .set('Cookie', ownerCookie)
        .expect(200)
    ).body.data;
    expect(pinnedV1.state).toBe('SUPERSEDED');
    expect(pinnedV1.standardRetailMinor).toBe('4000');
    expect(pinnedV1.snapshot.standardRetailMinor).toBe('4000');

    await request(server)
      .patch(`/v1/packages/${pkg.id}/versions/${v1Id}`)
      .set('Cookie', ownerCookie)
      .send({ standardRetailMinor: 1 })
      .expect(409);

    // E5: Reseller assignment + customer agreement + floor enforcement
    const resellerRef = randomUUID();
    const subscriberRef = randomUUID();

    // Wholesale below baseCostMinor (1500) blocked
    await request(server)
      .post('/v1/pricing/reseller-assignments')
      .set('Cookie', ownerCookie)
      .send({ resellerRef, packageId: pkg.id, wholesaleMinor: 1000, currency: 'USD' })
      .expect(409);

    await request(server)
      .post('/v1/pricing/reseller-assignments')
      .set('Cookie', ownerCookie)
      .send({
        resellerRef,
        packageId: pkg.id,
        wholesaleMinor: 2800,
        resellerRetailMinor: 3800,
        currency: 'USD',
      })
      .expect(201);

    // Below-cost customer price blocked without override
    await request(server)
      .post('/v1/pricing/customer-agreements')
      .set('Cookie', ownerCookie)
      .send({
        subscriberRef,
        packageId: pkg.id,
        resellerRef,
        agreedRetailMinor: 2000,
        currency: 'USD',
      })
      .expect(403);

    // Allowed WITH explicit admin override & reason
    const overrideAgreement = (
      await request(server)
        .post('/v1/pricing/customer-agreements')
        .set('Cookie', ownerCookie)
        .send({
          subscriberRef,
          packageId: pkg.id,
          resellerRef,
          agreedRetailMinor: 2500,
          currency: 'USD',
          isAdminOverride: true,
          overrideReason: 'MD approved retention discount',
        })
        .expect(201)
    ).body.data;
    expect(overrideAgreement.isAdminOverride).toBe(true);

    // 13-day proration golden checks (USD exact cents & PKR step-10 suggestion)
    const usdRes = (
      await request(server)
        .post('/v1/pricing/resolve')
        .set('Cookie', ownerCookie)
        .send({ packageId: pkg.id, resellerRef, days: 13, decimalsOverride: 2, enforceStepOverride: false })
        .expect(200)
    ).body.data;
    expect(usdRes.source).toBe('RESELLER_RETAIL');
    expect(usdRes.proration.suggestedCustomerMinor).toBe('1647'); // 3800*13/30
    expect(usdRes.proration.walletDeductionMinor).toBe('1213'); // 2800*13/30

    const pkrRes = (
      await request(server)
        .post('/v1/pricing/prorate')
        .set('Cookie', ownerCookie)
        .send({
          monthlyRetailMinor: 2500,
          monthlyWholesaleMinor: 1800,
          days: 13,
          currency: 'PKR',
          decimals: 0,
          enforceStep: true,
          priceStepMinor: 10,
        })
        .expect(200)
    ).body.data;
    expect(pkrRes.exactRetailMinor).toBe('1083');
    expect(pkrRes.suggestedCustomerMinor).toBe('1080');
    expect(pkrRes.walletDeductionMinor).toBe('780');

    // Zalpro policy dictionary endpoint & package parity fields round-trip + snapshot freeze
    const dictRes = (await request(server).get('/v1/policies/dictionary').set('Cookie', ownerCookie).expect(200)).body
      .data;
    expect(dictRes.attributes.some((a: { attribute: string }) => a.attribute === 'Simultaneous-Use')).toBe(true);
    expect(dictRes.operators).toContain(':=');

    const zalproPkg = (
      await request(server)
        .post('/v1/packages')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Zalpro 5 Mbps',
          code: `Z5M-${runId}`,
          description: '5 Mbps home fiber',
          serviceType: 'PPPOE',
          version: {
            invoiceDescription: 'Techways 5 Mbps Monthly',
            defaultBillingType: 'PREPAID',
            autoRenewDefault: false,
            autoPaymentDefault: true,
            pool: '5MB',
            expirePool: 'Expired',
            allowSelfActivation: false,
            applyToResellers: true,
            applyMode: 'NEXT_RENEWAL',
            durationValue: 1,
            durationUnit: 'MONTH',
            fixedExpiryEnabled: false,
            fixedExpiryAccountingEnabled: true,
            fixedExpiryAccounting: 'DAILY',
            fixedExpiryTimeEnabled: true,
            fixedExpiryTime: '12:00:00',
            addRemainingDays: true,
            downloadKbps: 5000,
            uploadKbps: 5000,
            bandwidthAllocationEnabled: true,
            addRemainingVolumes: false,
            dataQuotaEnabled: true,
            dataQuotaMb: 1048576,
            dataQuotaExceedAction: 'THROTTLE',
            fupDataEnabled: true,
            fupDataQuotaMb: 1048576,
            fupDataDownloadKbps: 1000,
            fupDataUploadKbps: 1000,
            addRemainingSession: false,
            sessionQuotaEnabled: false,
            sessionQuotaExceedAction: 'DISCONNECT',
            sessionFupEnabled: false,
            currency: 'USD',
            standardRetailMinor: 2500,
            baseCostMinor: 1500,
            taxFeeRules: [
              { id: 'fee-1', name: 'Extra Fee', kind: 'FEE', mode: 'PERCENT', rateBps: 200, taxable: false, order: 1 },
              { id: 'tax-1', name: 'GST/VAT', kind: 'TAX', mode: 'PERCENT', rateBps: 1500, taxable: true, order: 2 },
            ],
          },
        })
        .expect(201)
    ).body.data;
    const zVerId = zalproPkg.versions[0].id;
    const zPub = (
      await request(server)
        .post(`/v1/packages/${zalproPkg.id}/versions/${zVerId}/publish`)
        .set('Cookie', ownerCookie)
        .expect(200)
    ).body.data;
    expect(zPub.invoiceDescription).toBe('Techways 5 Mbps Monthly');
    expect(zPub.autoPaymentDefault).toBe(true);
    expect(zPub.pool).toBe('5MB');
    expect(zPub.expirePool).toBe('Expired');
    expect(zPub.addRemainingDays).toBe(true);
    expect(zPub.fupDataEnabled).toBe(true);
    expect(zPub.fupDataDownloadKbps).toBe(1000);
    expect(zPub.snapshot.fixedExpiryTime).toBe('12:00:00');
    expect(zPub.snapshot.fixedExpiryTimeEnabled).toBe(true);
    expect(zPub.snapshot.fixedExpiryEnabled).toBe(false);
    expect(zPub.snapshot.applyToResellers).toBe(true);

    // Edit metadata works on published package
    const edited = (
      await request(server)
        .patch(`/v1/packages/${zalproPkg.id}`)
        .set('Cookie', ownerCookie)
        .send({ name: 'Zalpro 5 Mbps Plus', enabled: false })
        .expect(200)
    ).body.data;
    expect(edited.name).toBe('Zalpro 5 Mbps Plus');
    expect(edited.enabled).toBe(false);

    // Deleting a published package MUST be blocked; archive/restore allowed
    await request(server).delete(`/v1/packages/${zalproPkg.id}`).set('Cookie', ownerCookie).expect(409);
    await request(server).post(`/v1/packages/${zalproPkg.id}/archive`).set('Cookie', ownerCookie).expect(200);
    await request(server).post(`/v1/packages/${zalproPkg.id}/restore`).set('Cookie', ownerCookie).expect(200);

    // Deleting an unused draft-only package succeeds
    const draftOnly = (
      await request(server)
        .post('/v1/packages')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Temp Draft',
          code: `TMP-${runId}`,
          version: { downloadKbps: 1000, uploadKbps: 1000, standardRetailMinor: 100 },
        })
        .expect(201)
    ).body.data;
    await request(server).delete(`/v1/packages/${draftOnly.id}`).set('Cookie', ownerCookie).expect(200);
  });
});
