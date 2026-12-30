import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '@isp/database';
import { writeAudit } from '@isp/audit';
import { enqueueEvent } from '@isp/queue';
import { Errors } from '../common/errors';
import type { AuthContext } from '../common/auth-context';
import { decodeCursor, listQuerySchema, paged } from '../common/pagination';
import { isUniqueViolation } from '../common/prisma-errors';
import { parseWith } from '../common/zod';
import { DatabaseService } from '../database/database.module';

const listBranchesQuerySchema = listQuerySchema.extend({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  q: z.string().trim().max(100).optional(),
});

export const createBranchSchema = z.object({
  name: z.string().trim().min(2, 'Branch name is too short.').max(100),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,12}$/, 'Use 2-12 letters, digits, hyphen or underscore.'),
});

export const updateBranchSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .refine((v) => v.name !== undefined || v.status !== undefined, 'Provide a name or status to update.');

type BranchRow = {
  id: string;
  name: string;
  code: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

function toBranch(b: BranchRow) {
  return {
    id: b.id,
    name: b.name,
    code: b.code,
    status: b.status,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}

@Injectable()
export class BranchesService {
  constructor(private readonly db: DatabaseService) {}

  private scope(auth: AuthContext): Prisma.BranchWhereInput {
    return { tenantId: auth.tenantId!, ...(auth.branchId ? { id: auth.branchId } : {}) };
  }

  async list(auth: AuthContext, rawQuery: unknown) {
    const query = parseWith(listBranchesQuerySchema, rawQuery ?? {});
    const cursorId = query.cursor ? decodeCursor(query.cursor) : null;
    const where: Prisma.BranchWhereInput = {
      ...this.scope(auth),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { code: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      if (cursorId) {
        const anchor = await tx.branch.findFirst({
          where: { ...this.scope(auth), id: cursorId },
          select: { id: true },
        });
        if (!anchor)
          throw Errors.badRequest('INVALID_CURSOR', 'The page cursor is not valid. Start from the first page.');
      }
      const rows = await tx.branch.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      return paged(rows.map(toBranch), query.limit);
    });
  }

  async create(auth: AuthContext, input: z.infer<typeof createBranchSchema>) {
    if (auth.branchId) {
      throw Errors.forbidden(
        'BRANCH_SCOPE_EXCEEDED',
        'Your account manages a single branch, so it cannot create new branches.',
      );
    }
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const branch = await tx.branch.create({
          data: { tenantId: auth.tenantId!, name: input.name, code: input.code.toUpperCase() },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'branch.created',
          resourceType: 'branch',
          resourceId: branch.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { name: branch.name, code: branch.code },
        });
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'branch',
          aggregateId: branch.id,
          type: 'branch.created',
          correlationId: auth.requestId,
          payload: { branchId: branch.id, name: branch.name, code: branch.code },
        });
        return branch;
      });
      return { data: toBranch(created) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('BRANCH_CODE_TAKEN', 'A branch with this code already exists.');
      }
      throw error;
    }
  }

  async getOne(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const branch = await tx.branch.findFirst({ where: { ...this.scope(auth), id } });
      if (!branch) throw Errors.notFound('BRANCH_NOT_FOUND', 'Branch not found.');
      return { data: toBranch(branch) };
    });
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateBranchSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.branch.findFirst({ where: { ...this.scope(auth), id } });
      if (!before) throw Errors.notFound('BRANCH_NOT_FOUND', 'Branch not found.');
      if (input.status === 'INACTIVE') {
        if (auth.branchId && auth.branchId === id) {
          throw Errors.forbidden('CANNOT_DEACTIVATE_OWN_BRANCH', 'You cannot deactivate your own branch.');
        }
        if (before.code === 'HQ') {
          throw Errors.conflict('CANNOT_DEACTIVATE_HQ', 'The head office branch (HQ) cannot be deactivated.');
        }
      }
      const updated = await tx.branch.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'branch.updated',
        resourceType: 'branch',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before: { name: before.name, status: before.status },
          after: { name: updated.name, status: updated.status },
        },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'branch',
        aggregateId: updated.id,
        type: 'branch.updated',
        correlationId: auth.requestId,
        payload: { branchId: updated.id, name: updated.name, status: updated.status },
      });
      return { data: toBranch(updated) };
    });
  }
}
