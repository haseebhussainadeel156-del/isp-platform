import type { PrismaClient } from '@isp/database';
import type { Queue } from 'bullmq';
import { resolveQueueForEvent, type OutboxJobData, type WorkloadQueueName } from './constants';

interface OutboxRow {
  id: string;
  tenant_id: string | null;
  aggregate_type: string;
  aggregate_id: string;
  type: string;
  schema_version: number;
  payload: Record<string, unknown>;
  correlation_id: string | null;
  causation_id: string | null;
  occurred_at: Date;
}

export type QueueTarget = Queue | Record<WorkloadQueueName, Queue>;

function pickQueue(target: QueueTarget, eventType: string): Queue {
  if ('add' in target && typeof target.add === 'function') {
    return target;
  }
  const map = target as Record<WorkloadQueueName, Queue>;
  return map[resolveQueueForEvent(eventType)];
}

/**
 * Claims unpublished events with FOR UPDATE SKIP LOCKED, publishes them to the
 * workload-appropriate BullMQ queue using the outbox id as jobId (broker-side
 * dedupe), and marks them published in the same transaction.
 *
 * Must run with the admin (owner) connection because RLS scopes tenant reads.
 */
export async function relayOutboxOnce(admin: PrismaClient, target: QueueTarget, limit = 50): Promise<number> {
  return admin.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<OutboxRow[]>`
      SELECT id, tenant_id, aggregate_type, aggregate_id, type, schema_version,
             payload, correlation_id, causation_id, occurred_at
      FROM outbox_events
      WHERE published_at IS NULL
      ORDER BY occurred_at ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `;
    for (const row of rows) {
      const data: OutboxJobData = {
        id: row.id,
        tenantId: row.tenant_id,
        aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id,
        type: row.type,
        schemaVersion: row.schema_version,
        payload: row.payload ?? {},
        correlationId: row.correlation_id,
        causationId: row.causation_id,
        occurredAt: row.occurred_at.toISOString(),
      };
      const queue = pickQueue(target, row.type);
      await queue.add(row.type, data, {
        jobId: row.id,
        attempts: 5,
        backoff: { type: 'custom' },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
      });
      await tx.outboxEvent.update({
        where: { id: row.id },
        data: { publishedAt: new Date(), attempts: { increment: 1 } },
      });
    }
    return rows.length;
  });
}
