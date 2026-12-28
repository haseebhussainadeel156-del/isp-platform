import { PrismaClient } from '@prisma/client';
import { generateSyntheticData } from './generator';

function parseArg(name: string, fallback?: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

async function main() {
  const subscribers = Number(parseArg('subscribers', '1000'));
  if (!Number.isInteger(subscribers) || subscribers < 1 || subscribers > 500_000) {
    throw new Error(`Invalid --subscribers value: ${subscribers}`);
  }
  const url = process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error('Set ADMIN_DATABASE_URL or DATABASE_URL before running gen:data.');
  }

  const admin = new PrismaClient({ datasourceUrl: url });
  try {
    const result = await generateSyntheticData(admin, {
      subscribers,
      tenantSlug: parseArg('tenant-slug'),
      branches: Number(parseArg('branches', '3')),
      batchSize: Number(parseArg('batch-size', '1000')),
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await admin.$disconnect();
  }
}

main().catch((err) => {
  console.error('gen:data failed:', err);
  process.exit(1);
});
