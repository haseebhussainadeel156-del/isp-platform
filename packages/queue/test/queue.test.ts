import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@isp/database';
import {
  NOTIFICATION_QUEUE,
  OUTBOX_QUEUE,
  TenantConcurrencyLimiter,
  computeRetryDelayWithJitter,
  handleOutboxEvent,
  resolveQueueForEvent,
  type OutboxJobData,
} from '../src';
import { computeDailyTickKey } from '../../../apps/scheduler/src/scheduler';

describe('@isp/queue', () => {
  it('routes notification events separately from core outbox events', () => {
    expect(resolveQueueForEvent('auth.password_reset_requested')).toBe(NOTIFICATION_QUEUE);
    expect(resolveQueueForEvent('staff.invited')).toBe(NOTIFICATION_QUEUE);
    expect(resolveQueueForEvent('tenant.created')).toBe(OUTBOX_QUEUE);
    expect(resolveQueueForEvent('rbac.relogin_required')).toBe(OUTBOX_QUEUE);
  });

  it('computes bounded exponential retry delays with jitter', () => {
    expect(computeRetryDelayWithJitter(1, 1000, 60_000, () => 0)).toBe(500);
    expect(computeRetryDelayWithJitter(1, 1000, 60_000, () => 1)).toBe(1000);
    expect(computeRetryDelayWithJitter(3, 1000, 60_000, () => 1)).toBe(4000);
    expect(computeRetryDelayWithJitter(20, 1000, 60_000, () => 1)).toBe(60_000);
  });

  it('enforces bounded concurrency per tenant without blocking other tenants', () => {
    const limiter = new TenantConcurrencyLimiter(2);
    expect(limiter.tryAcquire('tenant-a')).toBe(true);
    expect(limiter.tryAcquire('tenant-a')).toBe(true);
    expect(limiter.tryAcquire('tenant-a')).toBe(false);
    // Tenant B is unaffected by Tenant A saturation.
    expect(limiter.tryAcquire('tenant-b')).toBe(true);
    limiter.release('tenant-a');
    expect(limiter.tryAcquire('tenant-a')).toBe(true);
    expect(limiter.activeCount('tenant-a')).toBe(2);
  });

  it('processes duplicate outbox job delivery exactly once via inbox deduplication', async () => {
    const seen = new Set<string>();
    const sideEffect = vi.fn().mockResolvedValue({ ok: true });
    const fakeAdmin = {
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
        const tx = {
          inboxDeduplication: {
            createMany: async ({ data }: { data: Array<{ consumer: string; dedupeKey: string }> }) => {
              const key = `${data[0].consumer}:${data[0].dedupeKey}`;
              if (seen.has(key)) return { count: 0 };
              seen.add(key);
              return { count: 1 };
            },
            update: vi.fn().mockResolvedValue({}),
          },
        };
        return fn(tx);
      },
    } as unknown as PrismaClient;

    const event: OutboxJobData = {
      id: 'evt-1',
      tenantId: 't-1',
      aggregateType: 'membership',
      aggregateId: 'm-1',
      type: 'staff.updated',
      schemaVersion: 1,
      payload: {},
      correlationId: 'corr-123',
      causationId: null,
      occurredAt: new Date().toISOString(),
    };

    expect(await handleOutboxEvent(fakeAdmin, event, sideEffect)).toBe('processed');
    expect(await handleOutboxEvent(fakeAdmin, event, sideEffect)).toBe('duplicate');
    expect(sideEffect).toHaveBeenCalledTimes(1);
  });

  it('produces DST-safe daily scheduler dedupe keys', () => {
    // 2026-03-08 is US spring-forward DST day (23-hour day in America/New_York).
    const before = new Date('2026-03-08T06:59:00Z'); // 01:59 EST
    const after = new Date('2026-03-08T07:01:00Z'); // 03:01 EDT
    expect(computeDailyTickKey(before, 'America/New_York')).toBe('daily-tick:America/New_York:2026-03-08');
    expect(computeDailyTickKey(after, 'America/New_York')).toBe('daily-tick:America/New_York:2026-03-08');

    const karachi = new Date('2026-12-31T20:00:00Z'); // already 2027-01-01 in Karachi
    expect(computeDailyTickKey(karachi, 'Asia/Karachi')).toBe('daily-tick:Asia/Karachi:2027-01-01');
  });
});
