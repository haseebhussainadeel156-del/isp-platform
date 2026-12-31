import * as crypto from 'node:crypto';
import type { PrismaClient } from '@isp/database';
import { localDateKey } from '@isp/domain';

/** Stable 64-bit key for PostgreSQL session advisory lock (unique to ISP scheduler). */
export const SCHEDULER_ADVISORY_LOCK_KEY = 74202601n;

/** Stable 64-bit key for pending margin auto-release advisory lock. */
export const MARGIN_RELEASE_LOCK_KEY = 74202602n;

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

export interface MarginReleaseResult {
  lockAcquired: boolean;
  releasedCount: number;
  releasedAmountMinor: string;
}

/**
 * Releases matured C-17 pending margin credits (pending_until <= now, released_at IS NULL)
 * from partner_wallets.pending_balance_minor into available_balance_minor.
 * Idempotent via source_event_key = 'mrel:<lineId>' and guarded by an advisory lock.
 */
export async function releasePendingMargins(
  admin: PrismaClient,
  now: Date = new Date(),
  batchSize = 200,
): Promise<MarginReleaseResult> {
  return admin.$transaction(async (tx) => {
    const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${MARGIN_RELEASE_LOCK_KEY}) AS locked
    `;
    if (lockRows[0]?.locked !== true) {
      return { lockAcquired: false, releasedCount: 0, releasedAmountMinor: '0' };
    }

    const matured = await tx.$queryRaw<
      Array<{
        id: string;
        tenant_id: string;
        wallet_id: string;
        entry_group_id: string;
        amount_minor: bigint;
        currency: string;
      }>
    >`
      SELECT id, tenant_id, wallet_id, entry_group_id, amount_minor, currency
      FROM "wallet_journal_lines"
      WHERE "line_type" = 'MARGIN_CREDIT'
        AND "pending_until" IS NOT NULL
        AND "pending_until" <= ${now}
        AND "released_at" IS NULL
      ORDER BY "pending_until" ASC
      LIMIT ${Math.min(Math.max(1, batchSize), 500)}
      FOR UPDATE SKIP LOCKED
    `;

    let releasedCount = 0;
    let releasedAmount = 0n;

    for (const line of matured) {
      const wallets = await tx.$queryRaw<
        Array<{ id: string; pending_balance_minor: bigint }>
      >`
        SELECT id, pending_balance_minor
        FROM "partner_wallets"
        WHERE id = ${line.wallet_id}::uuid AND tenant_id = ${line.tenant_id}::uuid
        FOR UPDATE
      `;
      const wallet = wallets[0];
      if (!wallet) continue;

      const releaseAmt =
        wallet.pending_balance_minor < line.amount_minor
          ? wallet.pending_balance_minor
          : line.amount_minor;

      await tx.$executeRaw`
        UPDATE "wallet_journal_lines"
        SET "released_at" = ${now}
        WHERE "id" = ${line.id}::uuid AND "released_at" IS NULL
      `;

      if (releaseAmt <= 0n) continue;

      await tx.$executeRaw`
        UPDATE "partner_wallets"
        SET
          "pending_balance_minor" = "pending_balance_minor" - ${releaseAmt},
          "available_balance_minor" = "available_balance_minor" + ${releaseAmt},
          "version" = "version" + 1,
          "updated_at" = ${now}
        WHERE "id" = ${wallet.id}::uuid
      `;

      const sourceEventKey = `mrel:${line.id}`;
      await tx.$executeRaw`
        INSERT INTO "wallet_journal_lines" (
          "id", "tenant_id", "wallet_id", "entry_group_id", "line_type",
          "amount_minor", "currency", "source_event_key", "description", "created_at"
        )
        VALUES (
          ${crypto.randomUUID()}::uuid,
          ${line.tenant_id}::uuid,
          ${wallet.id}::uuid,
          ${line.entry_group_id}::uuid,
          'RELEASE',
          ${releaseAmt},
          ${line.currency},
          ${sourceEventKey},
          'Pending margin released to available balance',
          ${now}
        )
        ON CONFLICT ("tenant_id", "source_event_key") DO NOTHING
      `;

      releasedCount += 1;
      releasedAmount += releaseAmt;
    }

    return {
      lockAcquired: true,
      releasedCount,
      releasedAmountMinor: releasedAmount.toString(),
    };
  });
}
