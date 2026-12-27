import { hashPassword } from '@isp/auth';
import { getEnv } from '@isp/config';
import { PrismaClient } from '@prisma/client';
import { seedDatabase } from './seed-core';

async function main(): Promise<void> {
  const env = getEnv();
  const prisma = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
  try {
    const devOwner =
      env.NODE_ENV === 'production'
        ? undefined
        : {
            email: env.DEV_OWNER_EMAIL.toLowerCase(),
            name: env.DEV_OWNER_NAME,
            passwordHash: await hashPassword(env.DEV_OWNER_PASSWORD),
          };
    const result = await seedDatabase(prisma, { devOwner });
    console.log(
      `[seed] permissions=${result.permissions} templates=${result.templates} devOwner=${result.devOwnerCreated ? devOwner?.email : 'unchanged'}`,
    );
    if (env.NODE_ENV !== 'production' && devOwner) {
      console.log(`[seed] Dev Platform Owner ready: ${devOwner.email} (password from DEV_OWNER_PASSWORD)`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('[seed] failed:', error);
  process.exit(1);
});
