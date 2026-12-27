import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { TENANT_SCOPED_TABLES, withTenantContext } from '../src/rls';
import { seedDatabase } from '../src/seed-core';

const runDbTests = process.env.RUN_DB_TESTS === 'true';
const describeDb = runDbTests ? describe : describe.skip;

const repoRoot = path.resolve(__dirname, '../../..');
const schemaPath = path.join(repoRoot, 'packages/database/prisma/schema.prisma');

describeDb('A2 migration, seed idempotency & PostgreSQL RLS', () => {
  it('applies migrations cleanly twice and seeds idempotently', async () => {
    const adminUrl = process.env.ADMIN_DATABASE_URL;
    if (!adminUrl) throw new Error('ADMIN_DATABASE_URL is required when RUN_DB_TESTS=true');

    const env = { ...process.env, DATABASE_URL: adminUrl };
    const prismaBin = require.resolve('prisma/build/index.js', { paths: [repoRoot] });

    // Run migrate deploy twice to confirm idempotency
    execFileSync(process.execPath, [prismaBin, 'migrate', 'deploy', '--schema', schemaPath], {
      cwd: repoRoot,
      env,
      stdio: 'pipe',
    });
    execFileSync(process.execPath, [prismaBin, 'migrate', 'deploy', '--schema', schemaPath], {
      cwd: repoRoot,
      env,
      stdio: 'pipe',
    });

    const admin = new PrismaClient({ datasourceUrl: adminUrl });
    try {
      const first = await seedDatabase(admin);
      const second = await seedDatabase(admin);
      expect(second.permissions).toBe(first.permissions);
      expect(second.templates).toBe(first.templates);

      // Assert every tenant-scoped table exists and has RLS enabled
      const rlsRows = await admin.$queryRaw<Array<{ relname: string; relrowsecurity: boolean }>>`
        SELECT c.relname, c.relrowsecurity
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
      `;
      const rlsMap = new Map(rlsRows.map((r) => [r.relname, r.relrowsecurity]));
      for (const table of TENANT_SCOPED_TABLES) {
        expect(rlsMap.has(table), `Missing table ${table}`).toBe(true);
        expect(rlsMap.get(table), `RLS not enabled on ${table}`).toBe(true);
      }
    } finally {
      await admin.$disconnect();
    }
  });

  it('returns ZERO rows as isp_app without app.tenant_id and isolates tenants A vs B', async () => {
    const adminUrl = process.env.ADMIN_DATABASE_URL;
    const appUrl = process.env.DATABASE_URL;
    if (!adminUrl || !appUrl) throw new Error('ADMIN_DATABASE_URL and DATABASE_URL are required');

    const admin = new PrismaClient({ datasourceUrl: adminUrl });
    const app = new PrismaClient({ datasourceUrl: appUrl });

    const tenantAId = randomUUID();
    const tenantBId = randomUUID();
    const userId = randomUUID();
    const membershipAId = randomUUID();
    const branchAId = randomUUID();
    const branchBId = randomUUID();
    const auditAId = randomUUID();
    const suffix = tenantAId.slice(0, 8);

    try {
      await admin.user.create({
        data: { id: userId, email: `rls-${suffix}@example.test`, name: 'RLS Test', status: 'ACTIVE' },
      });
      await admin.tenant.create({
        data: { id: tenantAId, name: 'Tenant A', slug: `rls-a-${suffix}` },
      });
      await admin.tenant.create({
        data: { id: tenantBId, name: 'Tenant B', slug: `rls-b-${suffix}` },
      });
      await admin.branch.create({
        data: { id: branchAId, tenantId: tenantAId, name: 'Branch A', code: `BA-${suffix}` },
      });
      await admin.branch.create({
        data: { id: branchBId, tenantId: tenantBId, name: 'Branch B', code: `BB-${suffix}` },
      });
      await admin.userMembership.create({
        data: { id: membershipAId, tenantId: tenantAId, userId, branchId: branchAId, status: 'ACTIVE' },
      });
      await admin.membershipPermission.create({
        data: { tenantId: tenantAId, membershipId: membershipAId, permissionCode: 'system.settings.read' },
      });
      await admin.invitation.create({
        data: {
          tenantId: tenantAId,
          membershipId: membershipAId,
          email: `invite-${suffix}@example.test`,
          tokenHash: `hash-${suffix}`,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      await admin.session.create({
        data: { userId, tenantId: tenantAId, membershipId: membershipAId, expiresAt: new Date(Date.now() + 3_600_000) },
      });
      await admin.setting.create({
        data: { tenantId: tenantAId, key: 'tenant.currency', value: 'USD' },
      });
      await admin.auditEvent.create({
        data: { id: auditAId, tenantId: tenantAId, actorType: 'SYSTEM', action: 'rls.test' },
      });
      await admin.outboxEvent.create({
        data: { tenantId: tenantAId, aggregateType: 'tenant', aggregateId: tenantAId, type: 'rls.test' },
      });
      await admin.fileObject.create({
        data: {
          tenantId: tenantAId,
          uploadedByUserId: userId,
          filename: 'test.txt',
          contentType: 'text/plain',
          sizeBytes: 4,
          sha256: '0'.repeat(64),
          storageKey: `rls/${suffix}/test.txt`,
        },
      });

      // 1. Without tenant context, isp_app MUST see ZERO rows on every tenant-scoped table
      for (const table of TENANT_SCOPED_TABLES) {
        const rows = await app.$queryRawUnsafe<Array<{ count: bigint }>>(
          `SELECT count(*)::bigint AS count FROM "${table}"`,
        );
        expect(Number(rows[0]?.count ?? -1), `Expected 0 rows on ${table} without tenant context`).toBe(0);
      }

      // 2. With Tenant A context, isp_app sees ONLY Tenant A rows (never Tenant B)
      const branchesAsA = await withTenantContext(app, tenantAId, (tx) => tx.branch.findMany());
      expect(branchesAsA.map((b) => b.id)).toEqual([branchAId]);

      const branchesAsB = await withTenantContext(app, tenantBId, (tx) => tx.branch.findMany());
      expect(branchesAsB.map((b) => b.id)).toEqual([branchBId]);

      // 3. Audit events are append-only (UPDATE & DELETE denied for isp_app)
      await expect(
        withTenantContext(
          app,
          tenantAId,
          (tx) => tx.$executeRaw`UPDATE "audit_events" SET "action" = 'tampered' WHERE "id" = ${auditAId}::uuid`,
        ),
      ).rejects.toThrow();
      await expect(
        withTenantContext(
          app,
          tenantAId,
          (tx) => tx.$executeRaw`DELETE FROM "audit_events" WHERE "id" = ${auditAId}::uuid`,
        ),
      ).rejects.toThrow();

      // 4. Stage B global secret tables are completely inaccessible to isp_app
      await expect(app.$queryRaw`SELECT count(*) FROM "mfa_recovery_codes"`).rejects.toThrow();
      await expect(app.$queryRaw`SELECT count(*) FROM "password_reset_tokens"`).rejects.toThrow();
    } finally {
      // Clean up test rows via admin (bypassing append-only trigger is intentionally avoided;
      // audit_events row stays in ephemeral test DB unless truncated/rebuilt).
      await admin.fileObject.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.outboxEvent.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.setting.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.session.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.invitation.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.membershipPermission.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.userMembership.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await admin.branch.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
      await app.$disconnect();
      await admin.$disconnect();
    }
  });
});
