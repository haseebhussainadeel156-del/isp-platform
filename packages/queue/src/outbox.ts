import * as crypto from 'node:crypto';
import type { Prisma, PrismaClient } from '@isp/database';

export type OutboxDb = Pick<PrismaClient, 'outboxEvent'> | Pick<Prisma.TransactionClient, 'outboxEvent'>;

export interface EnqueueInput {
  tenantId: string | null;
  aggregateType: string;
  aggregateId: string;
  type: string;
  payload: Record<string, unknown>;
  schemaVersion?: number;
  correlationId?: string | null;
  causationId?: string | null;
  /** Unique business key for idempotent scheduling (e.g. "daily-tick:2026-12-24"). */
  dedupeKey?: string | null;
}

/**
 * Writes an outbox event inside the caller's transaction.
 * Commit of the business change and the event is atomic: no dual-write problem.
 */
export async function enqueueEvent(db: OutboxDb, input: EnqueueInput): Promise<string> {
  const id = crypto.randomUUID();
  await db.outboxEvent.create({
    data: {
      id,
      tenantId: input.tenantId,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      type: input.type,
      schemaVersion: input.schemaVersion ?? 1,
      payload: input.payload as Prisma.InputJsonValue,
      correlationId: input.correlationId ?? null,
      causationId: input.causationId ?? null,
      dedupeKey: input.dedupeKey ?? null,
    },
  });
  return id;
}
