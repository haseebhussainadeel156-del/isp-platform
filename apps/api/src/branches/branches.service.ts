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

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const createBranchSchema = z.object({
  name: z.string().trim().min(2, 'Branch name is too short.').max(100),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,12}$/, 'Use 2-12 letters, digits, hyphen or underscore.'),
  phone: optionalText(40),
  city: optionalText(80),
  address: optionalText(300),
  notes: optionalText(1000),
});

export const updateBranchSchema = z
  .object({
    name: z.string().trim().min(2, 'Branch name is too short.').max(100).optional(),
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{2,12}$/, 'Use 2-12 letters, digits, hyphen or underscore.')
      .optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    phone: optionalText(40),
    city: optionalText(80),
    address: optionalText(300),
    notes: optionalText(1000),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

type BranchRow = {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  city: string | null;
  address: string | null;
  notes: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

interface BranchCounts {
  staffCount: number;
  partnerCount: number;
  subscriberCount: number;
  areaCount: number;
}

function toBranch(b: BranchRow, counts?: BranchCounts) {
  return {
    id: b.id,
    name: b.name,
    code: b.code,
    phone: b.phone,
    city: b.city,
    address: b.address,
    notes: b.notes,
    status: b.status,
    ...(counts ?? {}),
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

  private async loadCountsMap(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchIds: string[],
  ): Promise<Map<string, BranchCounts>> {
    const map = new Map<string, BranchCounts>();
    for (const id of branchIds) {
      map.set(id, { staffCount: 0, partnerCount: 0, subscriberCount: 0, areaCount: 0 });
    }
    if (branchIds.length === 0) return map;

    const [staffGroups, partnerGroups, subGroups, areaGroups] = await Promise.all([
      tx.userMembership.groupBy({
        by: ['branchId'],
        where: { tenantId, branchId: { in: branchIds } },
        _count: { _all: true },
      }),
      tx.partner.groupBy({
        by: ['branchId'],
        where: { tenantId, branchId: { in: branchIds } },
        _count: { _all: true },
      }),
      tx.subscriber.groupBy({
        by: ['branchId'],
        where: { tenantId, branchId: { in: branchIds } },
        _count: { _all: true },
      }),
      tx.area.groupBy({
        by: ['branchId'],
        where: { tenantId, branchId: { in: branchIds } },
        _count: { _all: true },
      }),
    ]);

    for (const g of staffGroups) {
      if (g.branchId && map.has(g.branchId)) map.get(g.branchId)!.staffCount = g._count._all;
    }
    for (const g of partnerGroups) {
      if (g.branchId && map.has(g.branchId)) map.get(g.branchId)!.partnerCount = g._count._all;
    }
    for (const g of subGroups) {
      if (g.branchId && map.has(g.branchId)) map.get(g.branchId)!.subscriberCount = g._count._all;
    }
    for (const g of areaGroups) {
      if (g.branchId && map.has(g.branchId)) map.get(g.branchId)!.areaCount = g._count._all;
    }
    return map;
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
              { city: { contains: query.q, mode: 'insensitive' } },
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
      const page = paged(rows, query.limit);
      const countsMap = await this.loadCountsMap(
        tx,
        auth.tenantId!,
        page.data.map((b) => b.id),
      );
      return {
        ...page,
        data: page.data.map((b) => toBranch(b, countsMap.get(b.id))),
      };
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
          data: {
            tenantId: auth.tenantId!,
            name: input.name,
            code: input.code.toUpperCase(),
            phone: input.phone ?? null,
            city: input.city ?? null,
            address: input.address ?? null,
            notes: input.notes ?? null,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: branch.id,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'branch.created',
          resourceType: 'branch',
          resourceId: branch.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { name: branch.name, code: branch.code, city: branch.city },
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
      return { data: toBranch(created, { staffCount: 0, partnerCount: 0, subscriberCount: 0, areaCount: 0 }) };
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
      const countsMap = await this.loadCountsMap(tx, auth.tenantId!, [branch.id]);
      return { data: toBranch(branch, countsMap.get(branch.id)) };
    });
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateBranchSchema>) {
    try {
      return await this.db.withTenant(auth.tenantId!, async (tx) => {
        const before = await tx.branch.findFirst({ where: { ...this.scope(auth), id } });
        if (!before) throw Errors.notFound('BRANCH_NOT_FOUND', 'Branch not found.');

        const nextCode = input.code !== undefined ? input.code.toUpperCase() : undefined;
        if (nextCode !== undefined && nextCode !== before.code && before.code === 'HQ') {
          throw Errors.conflict('CANNOT_RENAME_HQ_CODE', 'The head office code (HQ) cannot be changed.');
        }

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
            ...(nextCode !== undefined ? { code: nextCode } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.city !== undefined ? { city: input.city } : {}),
            ...(input.address !== undefined ? { address: input.address } : {}),
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: updated.id,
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
            before: {
              name: before.name,
              code: before.code,
              status: before.status,
              phone: before.phone,
              city: before.city,
              address: before.address,
            },
            after: {
              name: updated.name,
              code: updated.code,
              status: updated.status,
              phone: updated.phone,
              city: updated.city,
              address: updated.address,
            },
          },
        });
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'branch',
          aggregateId: updated.id,
          type: 'branch.updated',
          correlationId: auth.requestId,
          payload: { branchId: updated.id, name: updated.name, code: updated.code, status: updated.status },
        });
        const countsMap = await this.loadCountsMap(tx, auth.tenantId!, [updated.id]);
        return { data: toBranch(updated, countsMap.get(updated.id)) };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('BRANCH_CODE_TAKEN', 'A branch with this code already exists.');
      }
      throw error;
    }
  }
}
