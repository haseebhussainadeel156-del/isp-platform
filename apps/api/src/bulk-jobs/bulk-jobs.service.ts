import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { Prisma } from '@isp/database';
import {
  InvalidStateTransitionError,
  transitionAccountState,
  type SubscriberAccountState,
} from '@isp/domain';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { DatabaseService } from '../database/database.module';

export const previewBulkJobSchema = z.object({
  jobType: z.enum(['BULK_OWNER_CHANGE', 'BULK_SUSPEND', 'BULK_TERMINATE']),
  filter: z
    .object({
      status: z.enum(['PROSPECT', 'ACTIVE', 'SUSPENDED', 'TERMINATED']).optional(),
      branchId: z.string().uuid().optional(),
      areaId: z.string().uuid().optional(),
      ownerMembershipId: z.string().uuid().optional(),
      subscriberIds: z.array(z.string().uuid()).max(2000).optional(),
    })
    .default({}),
  payload: z
    .object({
      newOwnerMembershipId: z.string().uuid().optional(),
      reason: z.string().trim().max(400).optional(),
    })
    .default({}),
});

export const runBulkJobSchema = z.object({
  batchSize: z.number().int().min(1).max(250).default(50),
  /** Optional limit of items to process in this call (useful for deterministic cancel/checkpoint tests). */
  maxItems: z.number().int().min(1).max(2000).optional(),
});

@Injectable()
export class BulkJobsService {
  constructor(private readonly db: DatabaseService) {}

  async list(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const jobs = await tx.bulkJob.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { data: jobs };
    });
  }

  async getOne(auth: AuthContext, jobId: string, itemStatus?: string, limit = 100) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const job = await tx.bulkJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
      if (!job) throw Errors.notFound('BULK_JOB_NOT_FOUND', 'Bulk job not found.');

      const items = await tx.bulkJobItem.findMany({
        where: {
          tenantId: auth.tenantId!,
          jobId: job.id,
          ...(itemStatus ? { status: itemStatus as Prisma.EnumBulkJobItemStatusFilter } : {}),
        },
        orderBy: { itemIndex: 'asc' },
        take: Math.min(Math.max(1, limit), 1000),
      });
      return { data: { job, items } };
    });
  }

  async preview(auth: AuthContext, input: z.infer<typeof previewBulkJobSchema>) {
    const permByType: Record<string, string> = {
      BULK_OWNER_CHANGE: 'subscriber.subscriber.update',
      BULK_SUSPEND: 'subscriber.service.suspend',
      BULK_TERMINATE: 'subscriber.subscriber.terminate',
    };
    if (!auth.currentPermissions.has(permByType[input.jobType])) {
      throw Errors.forbidden('FORBIDDEN', `You need ${permByType[input.jobType]} permission to preview ${input.jobType}.`);
    }
    if (input.jobType === 'BULK_OWNER_CHANGE' && !input.payload.newOwnerMembershipId) {
      throw Errors.validation('BULK_OWNER_CHANGE requires payload.newOwnerMembershipId.');
    }

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      if (input.jobType === 'BULK_OWNER_CHANGE' && input.payload.newOwnerMembershipId) {
        const owner = await tx.userMembership.findFirst({
          where: { id: input.payload.newOwnerMembershipId, tenantId: auth.tenantId! },
          select: { id: true },
        });
        if (!owner) throw Errors.badRequest('OWNER_NOT_FOUND', 'Target staff owner does not exist in this workspace.');
      }

      const where: Prisma.SubscriberWhereInput = {
        tenantId: auth.tenantId!,
        ...(auth.branchId ? { branchId: auth.branchId } : {}),
        ...(input.filter.status ? { status: input.filter.status } : {}),
        ...(!auth.branchId && input.filter.branchId ? { branchId: input.filter.branchId } : {}),
        ...(input.filter.areaId ? { areaId: input.filter.areaId } : {}),
        ...(input.filter.ownerMembershipId ? { ownerMembershipId: input.filter.ownerMembershipId } : {}),
        ...(input.filter.subscriberIds && input.filter.subscriberIds.length > 0
          ? { id: { in: input.filter.subscriberIds } }
          : {}),
      };

      const matched = await tx.subscriber.findMany({
        where,
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: 2000,
      });
      const targetIds = matched.map((m) => m.id);

      const job = await tx.bulkJob.create({
        data: {
          tenantId: auth.tenantId!,
          jobType: input.jobType,
          status: 'PREVIEW',
          filterSnapshot: input.filter as Prisma.InputJsonValue,
          targetIds,
          payload: input.payload as Prisma.InputJsonValue,
          totalCount: targetIds.length,
          createdByUserId: auth.userId,
        },
      });

      if (targetIds.length > 0) {
        await tx.bulkJobItem.createMany({
          data: targetIds.map((targetId, itemIndex) => ({
            tenantId: auth.tenantId!,
            jobId: job.id,
            targetId,
            itemIndex,
            status: 'PENDING',
          })),
          skipDuplicates: true,
        });
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'bulk_job.previewed',
        resourceType: 'bulk_job',
        resourceId: job.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { jobType: job.jobType, totalCount: job.totalCount },
      });

      return { data: job };
    });
  }

  async run(auth: AuthContext, jobId: string, input: z.infer<typeof runBulkJobSchema>) {
    // Verify permission per bulk job type
    const permByType: Record<string, string> = {
      BULK_OWNER_CHANGE: 'subscriber.subscriber.update',
      BULK_SUSPEND: 'subscriber.service.suspend',
      BULK_TERMINATE: 'subscriber.subscriber.terminate',
    };

    const meta = await this.db.withTenant(auth.tenantId!, async (tx) => {
      const job = await tx.bulkJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
      if (!job) throw Errors.notFound('BULK_JOB_NOT_FOUND', 'Bulk job not found.');
      if (!auth.currentPermissions.has(permByType[job.jobType])) {
        throw Errors.forbidden('FORBIDDEN', `You need ${permByType[job.jobType]} permission to run ${job.jobType}.`);
      }
      if (job.status === 'COMPLETED' || job.status === 'CANCELLED') {
        return job;
      }
      return tx.bulkJob.update({
        where: { id: job.id },
        data: { status: 'RUNNING', startedAt: job.startedAt ?? new Date() },
      });
    });

    if (meta.status === 'COMPLETED' || meta.status === 'CANCELLED') {
      return { data: meta };
    }

    const payload = (meta.payload ?? {}) as { newOwnerMembershipId?: string; reason?: string };
    let executedThisCall = 0;

    while (true) {
      if (input.maxItems !== undefined && executedThisCall >= input.maxItems) break;

      const batchTake =
        input.maxItems !== undefined
          ? Math.min(input.batchSize, input.maxItems - executedThisCall)
          : input.batchSize;

      const stepResult = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const freshJob = await tx.bulkJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
        if (!freshJob) throw Errors.notFound('BULK_JOB_NOT_FOUND', 'Bulk job not found.');

        if (freshJob.cancelRequested) {
          const cancelled = await tx.bulkJobItem.updateMany({
            where: { tenantId: auth.tenantId!, jobId, status: 'PENDING' },
            data: { status: 'CANCELLED', processedAt: new Date() },
          });
          const totals = await this.recomputeCountsTx(tx, auth.tenantId!, jobId);
          await tx.bulkJob.update({
            where: { id: jobId },
            data: { ...totals, status: 'CANCELLED', completedAt: new Date() },
          });
          return { done: true, processed: cancelled.count };
        }

        const pending = await tx.bulkJobItem.findMany({
          where: { tenantId: auth.tenantId!, jobId, status: 'PENDING' },
          orderBy: { itemIndex: 'asc' },
          take: batchTake,
        });

        if (pending.length === 0) {
          const totals = await this.recomputeCountsTx(tx, auth.tenantId!, jobId);
          const finalStatus =
            totals.failedCount === 0
              ? 'COMPLETED'
              : totals.succeededCount === 0
                ? 'FAILED'
                : 'PARTIAL';
          await tx.bulkJob.update({
            where: { id: jobId },
            data: { ...totals, status: finalStatus, completedAt: new Date() },
          });
          return { done: true, processed: 0 };
        }

        let lastIndex = freshJob.lastCheckpointIndex;
        for (const item of pending) {
          lastIndex = item.itemIndex;
          try {
            const sub = await tx.subscriber.findFirst({
              where: {
                id: item.targetId,
                tenantId: auth.tenantId!,
                ...(auth.branchId ? { branchId: auth.branchId } : {}),
              },
            });
            if (!sub) {
              await tx.bulkJobItem.update({
                where: { id: item.id },
                data: {
                  status: 'FAILED',
                  errorCode: 'NOT_FOUND',
                  errorMessage: 'Subscriber not found or outside branch scope.',
                  processedAt: new Date(),
                },
              });
              continue;
            }

            if (freshJob.jobType === 'BULK_OWNER_CHANGE') {
              await tx.subscriber.update({
                where: { id: sub.id },
                data: { ownerMembershipId: payload.newOwnerMembershipId ?? null },
              });
            } else if (freshJob.jobType === 'BULK_SUSPEND') {
              const nextState = transitionAccountState(sub.status as SubscriberAccountState, 'SUSPEND');
              await tx.subscriber.update({ where: { id: sub.id }, data: { status: nextState } });
            } else if (freshJob.jobType === 'BULK_TERMINATE') {
              const nextState = transitionAccountState(sub.status as SubscriberAccountState, 'TERMINATE');
              await tx.subscriber.update({
                where: { id: sub.id },
                data: { status: nextState, terminatedAt: new Date() },
              });
            }

            await writeAudit(tx, {
              tenantId: auth.tenantId,
              actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
              actorUserId: auth.userId,
              actorMembershipId: auth.membershipId,
              action: `subscriber.${freshJob.jobType.toLowerCase()}`,
              resourceType: 'subscriber',
              resourceId: sub.id,
              ip: auth.ip,
              userAgent: auth.userAgent,
              correlationId: auth.requestId,
              metadata: {
                bulkJobId: jobId,
                reason: payload.reason ?? null,
                ...(freshJob.jobType === 'BULK_OWNER_CHANGE'
                  ? { previousOwnerMembershipId: sub.ownerMembershipId, newOwnerMembershipId: payload.newOwnerMembershipId ?? null }
                  : { previousStatus: sub.status }),
              },
            });

            await tx.bulkJobItem.update({
              where: { id: item.id },
              data: { status: 'SUCCEEDED', processedAt: new Date() },
            });
          } catch (err) {
            const code = err instanceof InvalidStateTransitionError ? 'INVALID_STATE_TRANSITION' : 'ITEM_FAILED';
            const msg = err instanceof Error ? err.message : 'Failed to process item.';
            await tx.bulkJobItem.update({
              where: { id: item.id },
              data: { status: 'FAILED', errorCode: code, errorMessage: msg, processedAt: new Date() },
            });
          }
        }

        const totals = await this.recomputeCountsTx(tx, auth.tenantId!, jobId);
        await tx.bulkJob.update({
          where: { id: jobId },
          data: { ...totals, lastCheckpointIndex: lastIndex },
        });
        return { done: false, processed: pending.length };
      });

      executedThisCall += stepResult.processed;
      if (stepResult.done) break;
    }

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const updated = await tx.bulkJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'bulk_job.ran',
        resourceType: 'bulk_job',
        resourceId: jobId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          status: updated?.status,
          succeededCount: updated?.succeededCount,
          failedCount: updated?.failedCount,
          cancelledCount: updated?.cancelledCount,
        },
      });
      return { data: updated };
    });
  }

  async cancel(auth: AuthContext, jobId: string) {
    const permByType: Record<string, string> = {
      BULK_OWNER_CHANGE: 'subscriber.subscriber.update',
      BULK_SUSPEND: 'subscriber.service.suspend',
      BULK_TERMINATE: 'subscriber.subscriber.terminate',
    };
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const job = await tx.bulkJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
      if (!job) throw Errors.notFound('BULK_JOB_NOT_FOUND', 'Bulk job not found.');
      if (!auth.currentPermissions.has(permByType[job.jobType])) {
        throw Errors.forbidden('FORBIDDEN', `You need ${permByType[job.jobType]} permission to cancel ${job.jobType}.`);
      }
      if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') {
        return { data: job };
      }

      const cancelled = await tx.bulkJobItem.updateMany({
        where: { tenantId: auth.tenantId!, jobId: job.id, status: 'PENDING' },
        data: { status: 'CANCELLED', processedAt: new Date() },
      });
      const totals = await this.recomputeCountsTx(tx, auth.tenantId!, job.id);
      const updated = await tx.bulkJob.update({
        where: { id: job.id },
        data: { ...totals, cancelRequested: true, status: 'CANCELLED', completedAt: new Date() },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'bulk_job.cancelled',
        resourceType: 'bulk_job',
        resourceId: job.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { cancelledRemaining: cancelled.count, succeededCount: totals.succeededCount },
      });
      return { data: updated };
    });
  }

  private async recomputeCountsTx(tx: Prisma.TransactionClient, tenantId: string, jobId: string) {
    const groups = await tx.bulkJobItem.groupBy({
      by: ['status'],
      where: { tenantId, jobId },
      _count: { _all: true },
    });
    const get = (status: string) => groups.find((g) => g.status === status)?._count._all ?? 0;
    const succeededCount = get('SUCCEEDED');
    const failedCount = get('FAILED');
    const cancelledCount = get('CANCELLED');
    return {
      succeededCount,
      failedCount,
      cancelledCount,
      processedCount: succeededCount + failedCount + cancelledCount,
    };
  }
}
