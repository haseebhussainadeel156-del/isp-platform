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

describeDb('Stage F — Subscriber CRM, Lifecycle, Bulk Ops & Import/Export (real PostgreSQL + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let ownerCookie = '';
  let supportCookie = '';
  let tenantId = '';
  let packageId = '';

  beforeAll(async () => {
    const env = getEnv();
    admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    await seedDatabase(admin);

    const poEmail = `po-f-${runId}@platform.test`;
    const poPass = 'PlatformOwnerPass!23';
    await admin.user.create({
      data: {
        email: poEmail,
        name: 'PO Stage F',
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
        name: `Stage F ISP ${runId}`,
        slug: `stagef-${runId}`,
        ownerEmail: `owner-f-${runId}@isp.test`,
        ownerName: 'Owner F',
        ownerPassword: 'OwnerPassword!234',
      })
      .expect(201);
    tenantId = created.body.data.tenant.id;

    ownerCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `owner-f-${runId}@isp.test`, password: 'OwnerPassword!234', tenantSlug: `stagef-${runId}` })
        .expect(200),
    );

    // Create limited staff (support_agent) to verify hidden != authorized
    await request(server)
      .post('/v1/staff')
      .set('Cookie', ownerCookie)
      .send({
        email: `support-f-${runId}@isp.test`,
        name: 'Support F',
        password: 'SupportPassword!234',
        roleTemplateCode: 'support_agent',
      })
      .expect(201);

    supportCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `support-f-${runId}@isp.test`, password: 'SupportPassword!234', tenantSlug: `stagef-${runId}` })
        .expect(200),
    );

    // Create & publish a package for subscriber services
    const pkg = (
      await request(server)
        .post('/v1/packages')
        .set('Cookie', ownerCookie)
        .send({
          name: 'CRM Fiber 30M',
          code: `CF30-${runId}`,
          serviceType: 'PPPOE',
          version: {
            downloadKbps: 30000,
            uploadKbps: 15000,
            currency: 'USD',
            standardRetailMinor: 3500,
            baseCostMinor: 1200,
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

  it('F1, F2, F3, F4: custom fields, duplicate override, 360 profile, authz, lifecycle & idempotent renewal', async () => {
    const server = app.getHttpServer();

    // Custom field
    await request(server)
      .post('/v1/subscribers/custom-fields')
      .set('Cookie', ownerCookie)
      .send({ key: 'box_id', label: 'POP Box ID', fieldType: 'TEXT', required: true })
      .expect(201);

    // Create subscriber + initial service
    const created = (
      await request(server)
        .post('/v1/subscribers')
        .set('Cookie', ownerCookie)
        .send({
          displayName: 'Alice CRM',
          phone: '0092 (300) 555-0001',
          email: 'alice.crm@example.test',
          customFields: { box_id: 'BOX-77' },
          service: {
            packageId,
            username: `alice.${runId}`,
            credentialRef: 'vault:secret/never-leak-this',
            requestActivation: true,
          },
        })
        .expect(201)
    ).body.data;

    const subId = created.id;
    const svcId = created.services[0].id;
    expect(created.services[0].credentialRef).toBeUndefined();

    // Duplicate detected and blocked without override
    await request(server)
      .post('/v1/subscribers')
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'Alice Dupe',
        phone: '+923005550001',
        customFields: { box_id: 'BOX-78' },
      })
      .expect(400);

    // Duplicate override allowed with permission + reason (and audited)
    await request(server)
      .post('/v1/subscribers')
      .set('Cookie', ownerCookie)
      .send({
        displayName: 'Alice Household 2',
        phone: '+923005550001',
        customFields: { box_id: 'BOX-78' },
        duplicateOverride: true,
        duplicateOverrideReason: 'Separate apartment same contact phone',
      })
      .expect(201);

    // Outbox events emitted (no network calls)
    const outbox = await admin.outboxEvent.findMany({
      where: { tenantId, type: { in: ['subscriber.registered', 'service.activation_requested'] } },
    });
    expect(outbox.length).toBeGreaterThanOrEqual(2);

    // F2: 360 profile + hidden != authorized (support_agent cannot TERMINATE)
    const profile = (
      await request(server).get(`/v1/subscribers/${subId}`).set('Cookie', ownerCookie).expect(200)
    ).body.data;
    expect(profile.billing.empty).toBe(true);
    expect(profile.usage.empty).toBe(true);
    expect(profile.activity.length).toBeGreaterThan(0);
    expect(JSON.stringify(profile)).not.toContain('never-leak-this');

    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', supportCookie)
      .send({ command: 'TERMINATE', reason: 'Attempt unauthorized' })
      .expect(403);

    // F4: Lifecycle + idempotent renewal
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', ownerCookie)
      .send({ command: 'MARK_PROVISIONED' })
      .expect(200);

    // Invalid transition rejected
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', ownerCookie)
      .send({ command: 'MARK_PROVISIONED' })
      .expect(409);

    // Activate sets periodStart/End
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/activate`)
      .set('Cookie', ownerCookie)
      .send({ startAtIso: '2026-12-01T00:00:00.000Z', days: 30, invoiceBehavior: 'NONE_PHASE_2' })
      .expect(200);

    // Double-click renewal creates EXACTLY 1 renewal record
    const r1 = (
      await request(server)
        .post(`/v1/subscribers/${subId}/services/${svcId}/renew`)
        .set('Cookie', ownerCookie)
        .send({ periodStartIso: '2027-01-01T00:00:00.000Z', days: 30 })
        .expect(200)
    ).body.data;
    const r2 = (
      await request(server)
        .post(`/v1/subscribers/${subId}/services/${svcId}/renew`)
        .set('Cookie', ownerCookie)
        .send({ periodStartIso: '2027-01-01T00:00:00.000Z', days: 30 })
        .expect(200)
    ).body.data;
    expect(r1.idempotentReplay).toBe(false);
    expect(r2.idempotentReplay).toBe(true);
    expect(r2.renewal.id).toBe(r1.renewal.id);

    const renewalCount = await admin.serviceRenewal.count({ where: { serviceId: svcId } });
    expect(renewalCount).toBe(1);

    // Grace -> Suspend -> Reconnect -> Terminate
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', ownerCookie)
      .send({ command: 'ENTER_GRACE', graceDays: 3 })
      .expect(200);
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', ownerCookie)
      .send({ command: 'SUSPEND', reason: 'Unpaid test' })
      .expect(200);
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', ownerCookie)
      .send({ command: 'RECONNECT' })
      .expect(200);
    await request(server)
      .post(`/v1/subscribers/${subId}/services/${svcId}/transition`)
      .set('Cookie', ownerCookie)
      .send({ command: 'TERMINATE', reason: 'End test' })
      .expect(200);
  });

  it('F5: bulk job preview -> partial run -> cancel leaves completed done and rest cancelled accurately', async () => {
    const server = app.getHttpServer();
    const ids: string[] = [];

    for (let i = 0; i < 8; i++) {
      const s = (
        await request(server)
          .post('/v1/subscribers')
          .set('Cookie', ownerCookie)
          .send({
            displayName: `Bulk User ${i}`,
            phone: `+1555000${runId.slice(0, 2)}${String(i).padStart(2, '0')}`,
            customFields: { box_id: `BLK-${i}` },
          })
          .expect(201)
      ).body.data;
      ids.push(s.id);
      await request(server)
        .post(`/v1/subscribers/${s.id}/transition`)
        .set('Cookie', ownerCookie)
        .send({ command: 'ACTIVATE' })
        .expect(200);
    }

    const preview = (
      await request(server)
        .post('/v1/bulk-jobs/preview')
        .set('Cookie', ownerCookie)
        .send({ jobType: 'BULK_SUSPEND', filter: { subscriberIds: ids } })
        .expect(201)
    ).body.data;
    expect(preview.totalCount).toBe(8);

    // Run first 3 items only (checkpointed)
    const partial = (
      await request(server)
        .post(`/v1/bulk-jobs/${preview.id}/run`)
        .set('Cookie', ownerCookie)
        .send({ batchSize: 2, maxItems: 3 })
        .expect(200)
    ).body.data;
    expect(partial.succeededCount).toBe(3);

    // Cancel remaining 5
    const cancelled = (
      await request(server)
        .post(`/v1/bulk-jobs/${preview.id}/cancel`)
        .set('Cookie', ownerCookie)
        .expect(200)
    ).body.data;
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.succeededCount).toBe(3);
    expect(cancelled.cancelledCount).toBe(5);
    expect(cancelled.processedCount).toBe(8);
  });

  it('F6: import dry run with bad rows -> execute -> scoped expiring CSV export', async () => {
    const server = app.getHttpServer();

    const tpl = (await request(server).get('/v1/imports/template').set('Cookie', ownerCookie).expect(200)).body.data;
    expect(tpl.version).toBe('v1');

    const csv = [
      'display_name,type,phone,email,billing_type',
      `Imp Good 1,INDIVIDUAL,+15559990001,g1.${runId}@example.test,PREPAID`,
      `Imp Good 2,BUSINESS,+15559990002,g2.${runId}@example.test,POSTPAID`,
      `X,INDIVIDUAL,+15559990003,bad-email,PREPAID`, // invalid name + email
    ].join('\r\n');

    const validated = (
      await request(server)
        .post('/v1/imports/validate')
        .set('Cookie', ownerCookie)
        .send({ filename: 'test.csv', csvContent: csv, duplicatePolicy: 'REJECT' })
        .expect(201)
    ).body.data;
    expect(validated.totalRows).toBe(3);
    expect(validated.validRows).toBe(2);
    expect(validated.invalidRows).toBe(1);

    const executed = (
      await request(server)
        .post(`/v1/imports/${validated.id}/execute`)
        .set('Cookie', ownerCookie)
        .send({ batchSize: 10 })
        .expect(200)
    ).body.data;
    expect(executed.status).toBe('PARTIAL');
    expect(executed.importedRows).toBe(2);
    expect(executed.failedRows).toBe(1);

    // Scoped expiring export + download
    const exp = (
      await request(server)
        .post('/v1/exports/subscribers')
        .set('Cookie', ownerCookie)
        .send({ ttlHours: 24 })
        .expect(201)
    ).body.data;
    expect(exp.rowCount).toBeGreaterThanOrEqual(2);

    const dl = await request(server).get(`/v1/exports/${exp.id}/download`).set('Cookie', ownerCookie).expect(200);
    expect(dl.text).toContain('reference,display_name,type,status,phone,email');
    expect(dl.text).toContain('Imp Good 1');
  });
});
