export const OUTBOX_QUEUE = 'outbox-events';
export const NOTIFICATION_QUEUE = 'notifications';
export const DEAD_LETTER_QUEUE = 'dead-letter';

export type WorkloadQueueName = typeof OUTBOX_QUEUE | typeof NOTIFICATION_QUEUE;

/** Wire format of a job on the outbox queue. Keep JSON-serialisable. */
export interface OutboxJobData {
  id: string;
  tenantId: string | null;
  aggregateType: string;
  aggregateId: string;
  type: string;
  schemaVersion: number;
  payload: Record<string, unknown>;
  correlationId: string | null;
  causationId: string | null;
  occurredAt: string;
}

/** Routes events into separate queues by workload so notifications never block core events. */
export function resolveQueueForEvent(eventType: string): WorkloadQueueName {
  if (eventType.startsWith('auth.password_reset_') || eventType.startsWith('staff.invite')) {
    return NOTIFICATION_QUEUE;
  }
  return OUTBOX_QUEUE;
}

/**
 * Exponential retry delay with bounded jitter (50%..100% of exponential cap).
 * Prevents thundering-herd retries after transient Redis/DB/provider outages.
 */
export function computeRetryDelayWithJitter(
  attempt: number,
  baseMs = 1000,
  maxMs = 60_000,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const raw = Math.min(maxMs, baseMs * 2 ** (safeAttempt - 1));
  const jitterFactor = 0.5 + randomFn() * 0.5;
  return Math.max(1, Math.round(raw * jitterFactor));
}

/**
 * Bounded per-tenant concurrency guard so a noisy tenant cannot starve other tenants
 * inside a shared worker process.
 */
export class TenantConcurrencyLimiter {
  private readonly active = new Map<string, number>();

  constructor(private readonly maxPerTenant: number) {
    if (!Number.isInteger(maxPerTenant) || maxPerTenant < 1) {
      throw new Error(`maxPerTenant must be a positive integer (got ${maxPerTenant})`);
    }
  }

  tryAcquire(tenantId: string | null): boolean {
    const key = tenantId ?? '__platform__';
    const current = this.active.get(key) ?? 0;
    if (current >= this.maxPerTenant) return false;
    this.active.set(key, current + 1);
    return true;
  }

  release(tenantId: string | null): void {
    const key = tenantId ?? '__platform__';
    const current = this.active.get(key) ?? 0;
    if (current <= 1) {
      this.active.delete(key);
    } else {
      this.active.set(key, current - 1);
    }
  }

  activeCount(tenantId: string | null): number {
    return this.active.get(tenantId ?? '__platform__') ?? 0;
  }
}
