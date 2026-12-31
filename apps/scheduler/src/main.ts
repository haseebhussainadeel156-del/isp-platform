import { getEnv } from '@isp/config';
import { PrismaClient } from '@isp/database';
import { releasePendingMargins, runSchedulerTick } from './scheduler';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
  let stopping = false;
  let timer: NodeJS.Timeout | null = null;

  const tick = async () => {
    if (stopping) return;
    try {
      const result = await runSchedulerTick(admin, new Date(), 'UTC');
      if (result.enqueued) {
        console.log(`[scheduler] enqueued ${result.dedupeKey}`);
      } else if (!result.lockAcquired) {
        console.log('[scheduler] skipped tick (lock held by another instance)');
      }

      const marginResult = await releasePendingMargins(admin, new Date());
      if (marginResult.releasedCount > 0) {
        console.log(
          `[scheduler] released ${marginResult.releasedCount} pending margin(s) totaling ${marginResult.releasedAmountMinor} minor units`,
        );
      }
    } catch (err) {
      console.error('[scheduler] tick error:', err instanceof Error ? err.message : err);
    } finally {
      if (!stopping) {
        timer = setTimeout(() => void tick(), env.SCHEDULER_INTERVAL_MS);
      }
    }
  };

  console.log(`[scheduler] started (interval=${env.SCHEDULER_INTERVAL_MS}ms)`);
  void tick();

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimeout(timer);
    console.log(`[scheduler] shutting down on ${signal}`);
    await admin.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[scheduler] fatal:', err);
  process.exit(1);
});
