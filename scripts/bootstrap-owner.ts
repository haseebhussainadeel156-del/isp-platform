/**
 * One-time Platform Owner bootstrap for real deployments (SaaS / self-hosted).
 * Dev/test environments should use `npm run db:seed` instead (creates dev@local.dev).
 *
 * Usage:
 *   OWNER_EMAIL=admin@example.com OWNER_NAME="Admin" OWNER_PASSWORD='...' npm run bootstrap:owner
 */
import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { writeAudit } from '@isp/audit';
import { hashPassword } from '@isp/auth';
import { getEnv } from '@isp/config';
import { PrismaClient } from '@isp/database';
import { seedDatabase } from '../packages/database/src/seed-core';

const FORBIDDEN_PASSWORDS = new Set(['devpassword123', 'password', 'admin123456', 'changeme123']);

async function promptIfMissing(label: string, current?: string): Promise<string> {
  if (current && current.trim().length > 0) return current.trim();
  if (!input.isTTY) {
    throw new Error(`Missing required environment variable for non-interactive bootstrap: ${label}`);
  }
  const rl = readline.createInterface({ input, output });
  try {
    const answer = (await rl.question(`${label}: `)).trim();
    if (!answer) throw new Error(`${label} cannot be empty`);
    return answer;
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const env = getEnv();
  const email = (await promptIfMissing('OWNER_EMAIL', process.env.OWNER_EMAIL)).toLowerCase();
  const name = await promptIfMissing('OWNER_NAME', process.env.OWNER_NAME);
  const password = await promptIfMissing('OWNER_PASSWORD', process.env.OWNER_PASSWORD);

  if (password.length < 12) {
    throw new Error('OWNER_PASSWORD must be at least 12 characters long');
  }
  if (env.NODE_ENV === 'production' && FORBIDDEN_PASSWORDS.has(password.toLowerCase())) {
    throw new Error('Refusing weak/default password in production');
  }

  const admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
  try {
    // Ensure global permission registry and role templates exist first.
    await seedDatabase(admin);

    const existing = await admin.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.isPlatformOwner) {
        console.log(`[bootstrap] Platform Owner already exists: ${email} (no changes made)`);
        return;
      }
      throw new Error(`User ${email} already exists and is not a Platform Owner`);
    }

    const passwordHash = await hashPassword(password);
    await admin.$transaction(async (tx) => {
      const owner = await tx.user.create({
        data: {
          email,
          name,
          passwordHash,
          status: 'ACTIVE',
          isPlatformOwner: true,
        },
      });
      await writeAudit(tx, {
        tenantId: null,
        actorType: 'SYSTEM',
        actorUserId: owner.id,
        action: 'platform.owner_bootstrapped',
        resourceType: 'user',
        resourceId: owner.id,
        outcome: 'SUCCESS',
        metadata: { email, env: env.NODE_ENV },
      });
    });

    console.log(`[bootstrap] Created Platform Owner: ${email}`);
    console.log('[bootstrap] Next step: sign in and enroll TOTP MFA immediately.');
  } finally {
    await admin.$disconnect();
  }
}

main().catch((error) => {
  console.error('[bootstrap] failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
