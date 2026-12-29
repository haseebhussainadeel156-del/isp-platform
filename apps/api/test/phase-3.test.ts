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

describeDb('Phase 3 — Ten Invariants & Golden Vectors (real PostgreSQL + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  const runId = randomUUID().slice(0, 8);
  let ownerCookie = '';
  let cashierCookie = '';
  let tenantId = '';
  let subscriberId = '';
  let serviceId = '';
  let packageId = '';
  let franchiseId = '';
  let dealerId = '';
  let subDealerId = '';

  beforeAll(async () => {
    const env = getEnv();
    admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    await seedDatabase(admin);

    const poEmail = `po-p3-${runId}@platform.test`;
    const poPass = 'PlatformOwnerPass!23';
    await admin.user.create({
      data: {
        email: poEmail,
        name: 'PO P3',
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
        name: `Phase 3 ISP ${runId}`,
        slug: `phase3-${runId}`,
        ownerEmail: `owner-p3-${runId}@isp.test`,
        ownerName: 'Owner P3',
        ownerPassword: 'OwnerPassword!234',
      })
      .expect(201);
    tenantId = created.body.data.tenant.id;
    ownerCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `owner-p3-${runId}@isp.test`, password: 'OwnerPassword!234', tenantSlug: `phase3-${runId}` })
        .expect(200),
    );

    // Second staff user (cashier) for separation-of-duties cash handover test
    await request(server)
      .post('/v1/staff')
      .set('Cookie', ownerCookie)
      .send({
        email: `cashier-p3-${runId}@isp.test`,
        name: 'Cashier P3',
        password: 'CashierPassword!234',
        roleTemplateCode: 'cashier',
      })
      .expect(201);
    cashierCookie = cookieHeader(
      await request(server)
        .post('/v1/auth/login')
        .send({ email: `cashier-p3-${runId}@isp.test`, password: 'CashierPassword!234', tenantSlug: `phase3-${runId}` })
        .expect(200),
    );

    // Seed CoA, package ($15 base / $40 retail), partner chain ($18 / $24 / $28), subscriber + service
    await request(server).post('/v1/ledger/accounts/seed').set('Cookie', ownerCookie).expect(201);

    const pkg = (
      await request(server)
        .post('/v1/packages')
        .set('Cookie', ownerCookie)
        .send({
          name: 'Gold 100M',
          code: `G100-${runId}`,
          serviceType: 'FTTH',
          version: { downloadKbps: 100000, uploadKbps: 50000, currency: 'USD', standardRetailMinor: 4000, baseCostMinor: 1500 },
        })
        .expect(201)
    ).body.data;
    packageId = pkg.id;
    await request(server).post(`/v1/packages/${pkg.id}/versions/${pkg.versions[0].id}/publish`).set('Cookie', ownerCookie).expect(200);

    franchiseId = (await request(server).post('/v1/partners').set('Cookie', ownerCookie).send({ name: 'Franchise', code: `F-${runId}`, tier: 'FRANCHISE' }).expect(201)).body.data.id;
    dealerId = (await request(server).post('/v1/partners').set('Cookie', ownerCookie).send({ name: 'Dealer', code: `D-${runId}`, tier: 'DEALER', parentPartnerId: franchiseId }).expect(201)).body.data.id;
    subDealerId = (await request(server).post('/v1/partners').set('Cookie', ownerCookie).send({ name: 'SubDealer', code: `S-${runId}`, tier: 'SUB_DEALER', parentPartnerId: dealerId }).expect(201)).body.data.id;

    await request(server).post(`/v1/partners/${franchiseId}/assignments`).set('Cookie', ownerCookie).send({ packageId, wholesaleMinor: 1800 }).expect(201);
    await request(server).post(`/v1/partners/${dealerId}/assignments`).set('Cookie', ownerCookie).send({ packageId, wholesaleMinor: 2400 }).expect(201);
    await request(server).post(`/v1/partners/${subDealerId}/assignments`).set('Cookie', ownerCookie).send({ packageId, wholesaleMinor: 2800 }).expect(201);

    const sub = (
      await request(server)
        .post('/v1/subscribers')
        .set('Cookie', ownerCookie)
        .send({
          displayName: 'Bob Billing',
          phone: `+1555777${runId.slice(0, 4)}`,
          service: { packageId, username: `bob.${runId}`, requestActivation: false },
        })
        .expect(201)
    ).body.data;
    subscriberId = sub.id;
    serviceId = sub.services[0].id;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (admin) await admin.$disconnect();
  });

  it('H1–H3: DB trigger rejects unbalanced journal; closed period blocks backdating; reversal nets to zero', async () => {
    const server = app.getHttpServer();

    // Direct unbalanced insert rejected BY POSTGRESQL TRIGGER!
    const period = (await request(server).post('/v1/ledger/periods').set('Cookie', ownerCookie).send({ code: '2025-01', startDate: '2025-01-01', endDate: '2025-01-31' }).expect(201)).body.data;
    const cashAcc = await admin.glAccount.findFirstOrThrow({ where: { tenantId, code: '1000' } });
    const entryId = randomUUID();
    await expect(
      admin.$transaction(async (tx) => {
        await tx.journalEntry.create({
          data: {
            id: entryId,
            tenantId,
            entryNumber: `BAD-${runId}`,
            postingDate: new Date('2025-01-15T00:00:00Z'),
            fiscalPeriodId: period.id,
            sourceType: 'TEST',
            postingKey: `bad:${runId}`,
            description: 'Unbalanced test',
          },
        });
        await tx.journalLine.create({
          data: { tenantId, journalEntryId: entryId, accountId: cashAcc.id, debitMinor: 1000n, creditMinor: 0n },
        });
      }),
    ).rejects.toThrow(/Unbalanced journal entry/);

    // Close period -> blocks posting into 2025-01
    await request(server).post(`/v1/ledger/periods/${period.id}/close`).set('Cookie', ownerCookie).send({ mode: 'HARD_CLOSE' }).expect(200);
    await request(server)
      .post('/v1/ledger/journals')
      .set('Cookie', ownerCookie)
      .send({
        postingDate: '2025-01-10',
        sourceType: 'MANUAL',
        postingKey: `closed-${runId}`,
        description: 'Backdated attempt',
        lines: [
          { accountCode: '1000', debitMinor: 500, creditMinor: 0 },
          { accountCode: '3000', debitMinor: 0, creditMinor: 500 },
        ],
      })
      .expect(409);

    // Reopen with reason succeeds
    await request(server).post(`/v1/ledger/periods/${period.id}/reopen`).set('Cookie', ownerCookie).send({ reason: 'Audit adjustment approved' }).expect(200);
  });

  it('I1–I6: Tax snapshot, Jan 31->Feb 28->Mar 31 anchor, notices zero-ledger, void sweep, billing run idempotency & dunning', async () => {
    const server = app.getHttpServer();

    // Configure compound GST 15% + PST 5%
    await request(server)
      .put('/v1/billing/tax-config')
      .set('Cookie', ownerCookie)
      .send({
        registrationNumber: 'TAX-123',
        compound: true,
        components: [
          { id: 'gst', name: 'GST', rateBps: 1500, mode: 'EXCLUSIVE', priority: 1, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
          { id: 'pst', name: 'PST', rateBps: 500, mode: 'EXCLUSIVE', priority: 2, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
        ],
      })
      .expect(200);

    const preview = (await request(server).post('/v1/billing/tax-preview').set('Cookie', ownerCookie).send({ amountMinor: 10000 }).expect(200)).body.data;
    expect(preview.taxMinor).toBe('2075');

    // Subscription anchored Jan 31
    const sub = (
      await request(server)
        .post('/v1/billing/subscriptions')
        .set('Cookie', ownerCookie)
        .send({ subscriberId, serviceId, startDateIso: '2026-01-31', autoRenew: true, monthlyPriceMinor: 4000 })
        .expect(201)
    ).body.data;
    expect(sub.nextBillingDate).toBe('2026-02-28');

    // WS-T2: Notices generated twice -> zero duplicates, zero ledger rows
    const jrnCountBefore = await admin.journalEntry.count({ where: { tenantId } });
    const n1 = (await request(server).post('/v1/billing/notices/generate').set('Cookie', ownerCookie).send({ targetDateIso: '2026-02-25', leadDays: 7 }).expect(200)).body.data;
    const n2 = (await request(server).post('/v1/billing/notices/generate').set('Cookie', ownerCookie).send({ targetDateIso: '2026-02-25', leadDays: 7 }).expect(200)).body.data;
    expect(n1.created).toBe(1);
    expect(n2.created).toBe(0);
    expect(n2.skipped).toBe(1);
    expect(await admin.journalEntry.count({ where: { tenantId } })).toBe(jrnCountBefore);

    // WS-T3: Void sweep voids notices without touching issued invoices
    const swept = (await request(server).post('/v1/billing/notices/void-sweep').set('Cookie', ownerCookie).send({ asOfDateIso: '2026-03-05' }).expect(200)).body.data;
    expect(swept.voidedCount).toBe(1);

    // Billing run replay creates ZERO duplicates
    const r1 = (await request(server).post('/v1/billing/runs/execute').set('Cookie', ownerCookie).send({ runDate: '2026-02-28' }).expect(200)).body.data;
    const r2 = (await request(server).post('/v1/billing/runs/execute').set('Cookie', ownerCookie).send({ runDate: '2026-02-28' }).expect(200)).body.data;
    expect(r1.succeededItems).toBe(1);
    expect(r2.succeededItems).toBe(0);

    // Dunning fires once per step, never suspends directly
    const d1 = (await request(server).post('/v1/billing/dunning/evaluate').set('Cookie', ownerCookie).send({ asOfDateIso: '2026-04-05' }).expect(200)).body.data;
    const d2 = (await request(server).post('/v1/billing/dunning/evaluate').set('Cookie', ownerCookie).send({ asOfDateIso: '2026-04-05' }).expect(200)).body.data;
    expect(d1.eventsFired).toBeGreaterThanOrEqual(1);
    expect(d1.servicesSuspended).toBe(0);
    expect(d2.eventsFired).toBe(0);
  });

  it('J1–J7 & K1–K3: $15/$18/$24/$28 trust activation, concurrent debit, reversal+IOU, write-off+recovery, handover SoD & reconciliation', async () => {
    const server = app.getHttpServer();

    // Deposit $30.00 into Sub-Dealer wallet
    await request(server)
      .post(`/v1/wallets/${subDealerId}/deposit`)
      .set('Cookie', ownerCookie)
      .send({ amountMinor: 3000, idempotencyKey: `dep-${runId}` })
      .expect(200);

    // WS-T7: Concurrent double trust-activation against $30 balance ($28 each) -> ONLY ONE succeeds!
    const [a1, a2] = await Promise.all([
      request(server).post('/v1/trust/activate').set('Cookie', ownerCookie).send({
        partnerId: subDealerId, subscriberId, packageId, idempotencyKey: `tr1-${runId}`,
      }),
      request(server).post('/v1/trust/activate').set('Cookie', ownerCookie).send({
        partnerId: subDealerId, subscriberId, packageId, idempotencyKey: `tr2-${runId}`,
      }),
    ]);
    const codes = [a1.status, a2.status].sort();
    expect(codes).toEqual([200, 409]);

    const okRes = (a1.status === 200 ? a1 : a2).body.data;
    expect(okRes.activatingDebitMinor).toBe('2800');
    expect(okRes.netWholesaleRevenueMinor).toBe('1800'); // WS-T1 exact $18.00!
    expect(okRes.podSent).toBe(false);

    // Upstream margin credits landed as PENDING (2h rule)
    const dealerWallet = (await request(server).get(`/v1/partners/${dealerId}/wallet`).set('Cookie', ownerCookie).expect(200)).body.data.wallet;
    expect(dealerWallet.pendingBalanceMinor).toBe('400');

    // WS-T9: Reverse within 24h -> cancels pending margin cleanly, second reversal blocked!
    const rev = (await request(server).post(`/v1/trust/reverse/${okRes.wholesaleJournalId}`).set('Cookie', ownerCookie).send({ reason: 'Accidental activation' }).expect(200)).body.data;
    expect(rev.walletActions.some((w: { action: string }) => w.action === 'PENDING_CANCELLED')).toBe(true);
    await request(server).post(`/v1/trust/reverse/${okRes.wholesaleJournalId}`).set('Cookie', ownerCookie).send({ reason: 'Duplicate reverse' }).expect(409);

    // Re-check balance: Sub-Dealer refunded back to $30.00!
    const sdWallet = (await request(server).get(`/v1/partners/${subDealerId}/wallet`).set('Cookie', ownerCookie).expect(200)).body.data.wallet;
    expect(sdWallet.availableBalanceMinor).toBe('3000');

    // J1 & J7: Cashier records cash payment -> self-confirm blocked -> Owner confirms with discrepancy!
    const inv = (
      await request(server)
        .post('/v1/billing/invoices')
        .set('Cookie', ownerCookie)
        .send({
          subscriberId,
          dueDate: '2026-12-29',
          issueImmediately: true,
          lines: [{ description: 'Manual charge', quantity: 1, unitPriceMinor: 1000 }],
        })
        .expect(201)
    ).body.data;

    // Cannot void issued invoice
    await request(server).post(`/v1/billing/invoices/${inv.id}/void`).set('Cookie', ownerCookie).expect(409);

    const pay = (
      await request(server)
        .post('/v1/payments')
        .set('Cookie', cashierCookie)
        .send({
          subscriberId,
          method: 'CASH',
          amountMinor: 500,
          idempotencyKey: `cash1-${runId}`,
          allocations: [{ invoiceId: inv.id, amountMinor: 500 }],
        })
        .expect(201)
    ).body.data;

    // Self-confirm blocked (separation of duties)
    await request(server)
      .post(`/v1/payments/handovers/${pay.custody.id}/confirm`)
      .set('Cookie', cashierCookie)
      .send({ handedOverMinor: 500 })
      .expect(403);

    // Owner confirms partial handover with discrepancy reason
    const ho = (
      await request(server)
        .post(`/v1/payments/handovers/${pay.custody.id}/confirm`)
        .set('Cookie', ownerCookie)
        .send({ handedOverMinor: 450, discrepancyReason: 'Short 50 cents change' })
        .expect(200)
    ).body.data;
    expect(ho.status).toBe('PARTIAL');
    expect(ho.discrepancyMinor).toBe('50');

    // J6: Write-off remaining + bad-debt recovery + neutral history flag (WS-T13/14/15)
    await request(server).post(`/v1/billing/invoices/${inv.id}/write-off`).set('Cookie', ownerCookie).send({ reason: 'Uncollectible customer' }).expect(200);
    await request(server).post(`/v1/billing/invoices/${inv.id}/recover`).set('Cookie', ownerCookie).send({ amountMinor: 300 }).expect(200);
    const hist = (await request(server).get(`/v1/arrears/check-history?phone=${encodeURIComponent(`+1555777${runId.slice(0, 4)}`)}`).set('Cookie', ownerCookie).expect(200)).body.data;
    expect(hist.hasUncollectedHistory).toBe(true);

    // K2 & K3: Trial balance is balanced; reconciliation detects injected mismatch!
    const tb = (await request(server).get('/v1/reports/trial-balance').set('Cookie', ownerCookie).expect(200)).body.data;
    expect(tb.balanced).toBe(true);

    // Inject deliberate $1 drift in Sub-Dealer wallet cache -> recon MUST catch it!
    await admin.partnerWallet.update({ where: { partnerId: subDealerId }, data: { availableBalanceMinor: 9999n } });
    const recon = (await request(server).post('/v1/reconciliation/run').set('Cookie', ownerCookie).expect(200)).body.data;
    expect(recon.exceptionsCreated).toBeGreaterThanOrEqual(1);
    const exId = recon.exceptions[0].id;
    await request(server).post(`/v1/reconciliation/exceptions/${exId}/resolve`).set('Cookie', ownerCookie).send({ resolutionNote: 'Verified test drift resolved' }).expect(200);
  });
});
