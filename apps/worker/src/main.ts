import { getEnv } from '@isp/config';
import { PrismaClient } from '@isp/database';
import {
  NOTIFICATION_QUEUE,
  OUTBOX_QUEUE,
  TenantConcurrencyLimiter,
  Worker,
  computeRetryDelayWithJitter,
  createDeadLetterQueue,
  createNotificationQueue,
  createOutboxQueue,
  createRedisConnection,
  handleOutboxEvent,
  relayOutboxOnce,
  type OutboxJobData,
} from '@isp/queue';

const MAX_PER_TENANT = 4;

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
  const producerRedis = createRedisConnection(env.REDIS_URL);
  const workerRedis = createRedisConnection(env.REDIS_URL);
  const notifyRedis = createRedisConnection(env.REDIS_URL);

  const queues = {
    [OUTBOX_QUEUE]: createOutboxQueue(producerRedis),
    [NOTIFICATION_QUEUE]: createNotificationQueue(producerRedis),
  };
  const dlq = createDeadLetterQueue(producerRedis);
  const limiter = new TenantConcurrencyLimiter(MAX_PER_TENANT);

  const makeProcessor =
    () =>
    async (job: {
      data: OutboxJobData;
      attemptsMade: number;
      moveToDelayed?: (timestamp: number, token?: string) => Promise<void>;
      token?: string;
    }) => {
      const tenantId = job.data.tenantId;
      if (!limiter.tryAcquire(tenantId)) {
        // Delay backpressure instead of burning retry attempts / sending healthy jobs to DLQ.
        if (typeof job.moveToDelayed === 'function') {
          await job.moveToDelayed(Date.now() + 2000, job.token);
          return 'delayed_throttled';
        }
        throw new Error(`Tenant concurrency cap (${MAX_PER_TENANT}) reached for ${tenantId ?? 'platform'}; retrying`);
      }
      try {
        const outcome = await handleOutboxEvent(admin, job.data);
        console.log(
          `[worker] event=${job.data.type} id=${job.data.id} corr=${job.data.correlationId ?? '-'} outcome=${outcome}`,
        );
        return outcome;
      } finally {
        limiter.release(tenantId);
      }
    };

  const workerOptions = {
    concurrency: 10,
    settings: {
      backoffStrategy: (attemptsMade: number) => computeRetryDelayWithJitter(attemptsMade, 1000, 60_000),
    },
  };

  const outboxWorker = new Worker<OutboxJobData>(OUTBOX_QUEUE, makeProcessor(), {
    ...workerOptions,
    connection: workerRedis,
  });
  const notifyWorker = new Worker<OutboxJobData>(NOTIFICATION_QUEUE, makeProcessor(), {
    ...workerOptions,
    connection: notifyRedis,
  });

  const attachDlq = (worker: Worker<OutboxJobData>) => {
    worker.on('failed', async (job, err) => {
      if (!job) return;
      const maxAttempts = job.opts.attempts ?? 5;
      if (job.attemptsMade >= maxAttempts) {
        await dlq.add(job.name, { ...job.data, failedReason: err.message }, { jobId: `dlq:${job.data.id}` });
        console.error(`[worker] moved to DLQ id=${job.data.id} type=${job.data.type}: ${err.message}`);
      }
    });
  };
  attachDlq(outboxWorker);
  attachDlq(notifyWorker);

  let stopping = false;
  let relayTimer: NodeJS.Timeout | null = null;
  const runRelay = async () => {
    if (stopping) return;
    try {
      const count = await relayOutboxOnce(admin, queues, 50);
      if (count > 0) console.log(`[worker] relayed ${count} outbox event(s)`);
    } catch (err) {
      console.error('[worker] relay error:', err instanceof Error ? err.message : err);
    } finally {
      if (!stopping) {
        relayTimer = setTimeout(() => void runRelay(), env.WORKER_RELAY_INTERVAL_MS);
      }
    }
  };
  void runRelay();

  console.log(`[worker] started (queues: ${OUTBOX_QUEUE}, ${NOTIFICATION_QUEUE}; dlq: ${dlq.name})`);

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    if (relayTimer) clearTimeout(relayTimer);
    console.log(`[worker] shutting down on ${signal}`);
    await Promise.allSettled([
      outboxWorker.close(),
      notifyWorker.close(),
      queues[OUTBOX_QUEUE].close(),
      queues[NOTIFICATION_QUEUE].close(),
      dlq.close(),
    ]);
    await Promise.allSettled([producerRedis.quit(), workerRedis.quit(), notifyRedis.quit(), admin.$disconnect()]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[worker] fatal:', err);
  process.exit(1);
});
