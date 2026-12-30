import * as crypto from 'node:crypto';
import type { PrismaClient } from '@isp/database';
import { localDateKey } from '@isp/domain';

/** Stable 64-bit key for PostgreSQL session advisory lock (unique to ISP scheduler). */
export const SCHEDULER_ADVISORY_LOCK_KEY = 74202601n;

/**
 * DST-safe daily dedupe key for a given IANA timezone.
 * Even across spring-forward / fall-back DST transitions, every calendar day maps
 * to exactly one unique key, preventing duplicates and catching up missed ticks.
 */
export function computeDailyTickKey(now: Date, timeZone = 'UTC'): string {
  const dateKey = localDateKey(now, timeZone);
  return `daily-tick:${timeZone}:${dateKey}`;
}

export interface SchedulerTickResult {
  lockAcquired: boolean;
  enqueued: boolean;
  dedupeKey: string;
}

/**
 * Attempts one scheduler tick guarded by a PostgreSQL advisory lock.
 * Safe to run on multiple instances and across crashes/restarts.
 */
export async function runSchedulerTick(
  admin: PrismaClient,
  now: Date = new Date(),
  timeZone = 'UTC',
): Promise<SchedulerTickResult> {
  const dedupeKey = computeDailyTickKey(now, timeZone);

  // Use a transaction-scoped advisory lock so Prisma's connection pool can never leak the lock.
  return admin.$transaction(async (tx) => {
    const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${SCHEDULER_ADVISORY_LOCK_KEY}) AS locked
    `;
    const locked = lockRows[0]?.locked === true;
    if (!locked) {
      return { lockAcquired: false, enqueued: false, dedupeKey };
    }

    const window = localDateKey(now, timeZone);
    const inserted = await tx.$executeRaw`
      INSERT INTO "outbox_events" (
        "id", "tenant_id", "aggregate_type", "aggregate_id", "type",
        "schema_version", "payload", "dedupe_key", "occurred_at", "created_at"
      )
      VALUES (
        ${crypto.randomUUID()}::uuid,
        NULL,
        'system',
        'scheduler',
        'system.daily_tick',
        1,
        ${JSON.stringify({ window, timeZone })}::jsonb,
        ${dedupeKey},
        ${now},
        ${now}
      )
      ON CONFLICT ("dedupe_key") DO NOTHING
    `;
    return { lockAcquired: true, enqueued: Number(inserted) > 0, dedupeKey };
  });
}
