import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import {
  DEAD_LETTER_QUEUE,
  NOTIFICATION_QUEUE,
  OUTBOX_QUEUE,
  type OutboxJobData,
  type WorkloadQueueName,
} from './constants';

export * from './constants';
export * from './outbox';
export * from './relay';
export * from './process-event';

/** BullMQ requires maxRetriesPerRequest = null on blocking connections. */
export function createRedisConnection(url: string): IORedis {
  return new IORedis(url, { maxRetriesPerRequest: null });
}

export function createOutboxQueue(connection: IORedis, name: WorkloadQueueName = OUTBOX_QUEUE): Queue<OutboxJobData> {
  return new Queue<OutboxJobData>(name, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'custom' },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
    },
  });
}

export function createNotificationQueue(connection: IORedis): Queue<OutboxJobData> {
  return createOutboxQueue(connection, NOTIFICATION_QUEUE);
}

export function createDeadLetterQueue(connection: IORedis): Queue<OutboxJobData & { failedReason: string }> {
  return new Queue<OutboxJobData & { failedReason: string }>(DEAD_LETTER_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    },
  });
}

export { Worker };
