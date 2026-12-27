import type { Prisma, PrismaClient } from '@isp/database';
import type { OutboxJobData } from './constants';

export const WORKER_CONSUMER = 'worker';

export type HandleResult = 'processed' | 'duplicate';

/**
 * Handles one outbox job exactly once as far as side effects are concerned.
 * The inbox row is inserted in the same transaction as the handler's effects:
 * - crash before commit  -> nothing happened, BullMQ retries
 * - success              -> redelivery finds the inbox row and returns "duplicate"
 */
export async function handleOutboxEvent(
  admin: PrismaClient,
  event: OutboxJobData,
  customDispatch?: (tx: Prisma.TransactionClient, event: OutboxJobData) => Promise<Record<string, unknown>>,
): Promise<HandleResult> {
  return admin.$transaction(async (tx) => {
    const inserted = await tx.inboxDeduplication.createMany({
      data: [{ consumer: WORKER_CONSUMER, dedupeKey: event.id, result: {} }],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return 'duplicate';

    const result = customDispatch ? await customDispatch(tx, event) : await dispatch(tx, event);

    await tx.inboxDeduplication.update({
      where: { consumer_dedupeKey: { consumer: WORKER_CONSUMER, dedupeKey: event.id } },
      data: {
        result: { ...result, correlationId: event.correlationId } as Prisma.InputJsonValue,
      },
    });
    return 'processed';
  });
}

async function dispatch(_tx: Prisma.TransactionClient, event: OutboxJobData): Promise<Record<string, unknown>> {
  switch (event.type) {
    case 'tenant.created':
      return { handled: 'tenant.created', tenantId: event.tenantId };
    case 'branch.created':
      return { handled: 'branch.created', branchId: event.aggregateId };
    case 'staff.invited':
      return { handled: 'staff.invited', membershipId: event.aggregateId };
    case 'staff.invite_accepted':
      return { handled: 'staff.invite_accepted', membershipId: event.aggregateId };
    case 'staff.updated':
      return { handled: 'staff.updated', membershipId: event.aggregateId };
    case 'staff.disabled':
      return { handled: 'staff.disabled', membershipId: event.aggregateId };
    case 'rbac.relogin_required':
      return { handled: 'rbac.relogin_required', membershipId: event.aggregateId };
    case 'auth.password_reset_requested':
      return { handled: 'auth.password_reset_requested', userId: event.aggregateId };
    case 'auth.password_reset_completed':
      return { handled: 'auth.password_reset_completed', userId: event.aggregateId };
    case 'auth.mfa_recovery_codes_regenerated':
      return { handled: 'auth.mfa_recovery_codes_regenerated', userId: event.aggregateId };
    case 'system.daily_tick':
      return { handled: 'system.daily_tick', window: event.payload.window ?? null };
    default:
      // Forward compatibility: unknown event types are acknowledged, never retried forever.
      return { handled: 'ignored', type: event.type };
  }
}
