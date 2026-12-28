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
import { runSchedulerTick } from '../../scheduler/src/scheduler';
import { AppModule } from '../dist/app.module';
import { configureApp } from '../dist/app.setup';

const runDbTests = process.env.RUN_DB_TESTS === 'true';
const describeDb = runDbTests ? describe : describe.skip;

function cookieHeader(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describeDb('Stage C — Audit, Scheduler, Files & Settings/Entitlements (real PostgreSQL)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let ownerCookie = '';
  let tenantId = '';
  let branchId = '';

  beforeAll(async () => {
    const env = getEnv();
    admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    await seedDatabase(admin);

    const poEmail = `po-c-${runId}@platform.test`;
    const poPass = 'PlatformOwnerPass!23';
    await admin.user.create({
      data: {
        email: poEmail,
        name: 'PO Stage C',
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
        name: `Stage C ISP ${runId}`,
        slug: `stagec-${runId}`,
        ownerEmail: `owner-c-${runId}@isp.test`,
        ownerName: 'Owner C',
        ownerPassword: 'OwnerPassword!234',
      })
      .expect(201);
    tenantId = created.body.data.tenant.id;
    branchId = created.body.data.headOffice.id;
    ownerCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `owner-c-${runId}@isp.test`, password: 'OwnerPassword!234', tenantSlug: `stagec-${runId}` })
        .expect(200),
    );
  });

  afterAll(async () => {
    if (app) await app.close();
    if (admin) await admin.$disconnect();
  });

  it('C2: scheduler advisory lock + dedupe prevents duplicate daily ticks', async () => {
    const tickTime = new Date(
      `2026-06-${String((parseInt(runId.slice(0, 2), 16) % 28) + 1).padStart(2, '0')}T08:00:00Z`,
    );
    const tz = `UTC`;
    const first = await runSchedulerTick(admin, tickTime, tz);
    const second = await runSchedulerTick(admin, tickTime, tz);
    expect(first.lockAcquired).toBe(true);
    expect(second.lockAcquired).toBe(true);
    // Second run on same date is guaranteed not to create a duplicate outbox row.
    expect(second.enqueued).toBe(false);
  });

  it('C4: file upload validates extension + MIME, downloads cleanly, and audits denied downloads', async () => {
    const server = app.getHttpServer();

    // Spoofed extension rejected even with allowed MIME type
    await request(server)
      .post('/v1/files')
      .set('Cookie', ownerCookie)
      .attach('file', Buffer.from('not really text'), { filename: 'payload.exe', contentType: 'text/plain' })
      .expect(400);

    // Valid upload + download cycle
    const up = await request(server)
      .post('/v1/files')
      .set('Cookie', ownerCookie)
      .attach('file', Buffer.from('hello stage c'), { filename: 'note.txt', contentType: 'text/plain' })
      .expect(201);
    const fileId: string = up.body.data.id;

    const dl = await request(server).get(`/v1/files/${fileId}/download`).set('Cookie', ownerCookie).expect(200);
    expect(dl.text).toBe('hello stage c');

    // Missing/foreign file download is denied AND audited
    const missingId = randomUUID();
    await request(server).get(`/v1/files/${missingId}/download`).set('Cookie', ownerCookie).expect(404);
    const deniedAudit = await admin.auditEvent.findFirst({
      where: { tenantId, action: 'file.download_denied', resourceId: missingId, outcome: 'DENIED' },
    });
    expect(deniedAudit).toBeTruthy();
  });

  it('C1 + C5: branch settings, secret-ref enforcement, entitlements, and correlation-filtered audit', async () => {
    const server = app.getHttpServer();
    const corrId = `corr-stage-c-${runId}`;

    // Raw secret rejected
    await request(server)
      .put('/v1/settings/smtp.password')
      .set('Cookie', ownerCookie)
      .set('X-Request-Id', corrId)
      .send({ value: 'my-plaintext-secret' })
      .expect(400);

    // Secret reference accepted and returned as reference only
    const refRes = await request(server)
      .put('/v1/settings/smtp.password')
      .set('Cookie', ownerCookie)
      .set('X-Request-Id', corrId)
      .send({ value: 'env:SMTP_PASSWORD' })
      .expect(200);
    expect(refRes.body.data.value).toBe('env:SMTP_PASSWORD');
    expect(refRes.body.data.isSecretRef).toBe(true);

    // Branch setting update + read
    await request(server)
      .put(`/v1/settings/branch/${branchId}/branch.timezone`)
      .set('Cookie', ownerCookie)
      .send({ value: 'Asia/Karachi' })
      .expect(200);
    const branchSettings = await request(server)
      .get(`/v1/settings/branch/${branchId}`)
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(branchSettings.body.data.find((s: { key: string }) => s.key === 'branch.timezone').value).toBe(
      'Asia/Karachi',
    );

    // Feature entitlements toggle
    await request(server)
      .put('/v1/settings/entitlements/ftth')
      .set('Cookie', ownerCookie)
      .send({ value: true })
      .expect(200);
    const ent = await request(server).get('/v1/settings/entitlements').set('Cookie', ownerCookie).expect(200);
    expect(ent.body.data.ftth).toBe(true);

    // Audit filtered by correlationId shows our request
    const auditRes = await request(server)
      .get('/v1/audit')
      .query({ correlationId: corrId })
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(auditRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.body.data.every((e: { correlationId: string }) => e.correlationId === corrId)).toBe(true);
  });
});
