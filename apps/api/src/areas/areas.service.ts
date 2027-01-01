import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { buildAreaTree, wouldCreateAreaCycle } from '@isp/domain';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';

export const areaTypeSchema = z.enum(['REGION', 'CITY', 'ZONE', 'STREET', 'OTHER']);
export const areaStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);

export const createAreaSchema = z.object({
  name: z.string().trim().min(2, 'Area name is too short.').max(120),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,24}$/, 'Use 2-24 letters, digits, hyphen, or underscore.'),
  branchId: z.string().uuid().optional(),
  parentId: z.string().uuid().nullable().optional(),
  areaType: areaTypeSchema.default('ZONE'),
  sortOrder: z.number().int().min(0).max(10000).default(0),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

export const updateAreaSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    branchId: z.string().uuid().optional(),
    parentId: z.string().uuid().nullable().optional(),
    areaType: areaTypeSchema.optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    status: areaStatusSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const createAreaGroupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{2,24}$/, 'Use 2-24 letters, digits, hyphen, or underscore.'),
  description: z.string().trim().max(400).nullable().optional(),
  areaIds: z.array(z.string().uuid()).max(500).default([]),
});

export const updateAreaGroupSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(400).nullable().optional(),
    areaIds: z.array(z.string().uuid()).max(500).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const setStaffAreaScopesSchema = z.object({
  areaIds: z.array(z.string().uuid()).max(500),
});

interface AreaRow {
  id: string;
  branchId: string | null;
  parentId: string | null;
  name: string;
  code: string;
  areaType: string;
  sortOrder: number;
  latitude: number | null;
  longitude: number | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

function toArea(row: AreaRow) {
  return {
    id: row.id,
    branchId: row.branchId,
    parentId: row.parentId,
    name: row.name,
    code: row.code,
    areaType: row.areaType,
    sortOrder: row.sortOrder,
    latitude: row.latitude,
    longitude: row.longitude,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class AreasService {
  constructor(private readonly db: DatabaseService) {}

  private branchFilter(auth: AuthContext, requestedBranchId?: string) {
    if (auth.branchId) {
      if (requestedBranchId && requestedBranchId !== auth.branchId) {
        throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view areas in your own branch.');
      }
      return { branchId: auth.branchId };
    }
    return requestedBranchId ? { branchId: requestedBranchId } : {};
  }

  async list(auth: AuthContext, branchId?: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.area.findMany({
        where: { tenantId: auth.tenantId!, ...this.branchFilter(auth, branchId) },
        include: {
          partnerAreas: {
            include: {
              partner: { select: { id: true, name: true, code: true, tier: true } },
            },
          },
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      return {
        data: rows.map((row) => ({
          ...toArea(row),
          partners: row.partnerAreas.map((pa) => ({
            id: pa.partner.id,
            name: pa.partner.name,
            code: pa.partner.code,
            tier: pa.partner.tier,
          })),
        })),
      };
    });
  }

  async tree(auth: AuthContext, branchId?: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.area.findMany({
        where: { tenantId: auth.tenantId!, ...this.branchFilter(auth, branchId) },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      return { data: buildAreaTree(rows.map(toArea)) };
    });
  }

  async create(auth: AuthContext, input: z.infer<typeof createAreaSchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        let resolvedBranchId: string;
        if (auth.branchId) {
          if (input.branchId && input.branchId !== auth.branchId) {
            throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only create areas inside your own branch.');
          }
          resolvedBranchId = auth.branchId;
        } else if (input.branchId) {
          const branch = await tx.branch.findFirst({
            where: { id: input.branchId, tenantId: auth.tenantId! },
            select: { id: true },
          });
          if (!branch) throw Errors.badRequest('BRANCH_NOT_FOUND', 'The selected branch does not exist.');
          resolvedBranchId = branch.id;
        } else {
          // Fall back to HQ (or oldest branch) when a caller omits branchId
          const defaultBranch =
            (await tx.branch.findFirst({
              where: { tenantId: auth.tenantId!, code: 'HQ' },
              select: { id: true },
            })) ??
            (await tx.branch.findFirst({
              where: { tenantId: auth.tenantId! },
              orderBy: { createdAt: 'asc' },
              select: { id: true },
            }));
          if (!defaultBranch) throw Errors.badRequest('BRANCH_REQUIRED', 'Choose a branch for this area.');
          resolvedBranchId = defaultBranch.id;
        }

        if (input.parentId) {
          const parent = await tx.area.findFirst({ where: { id: input.parentId, tenantId: auth.tenantId! } });
          if (!parent) {
            throw Errors.badRequest('AREA_PARENT_NOT_FOUND', 'The selected parent area does not exist in this workspace.');
          }
          if (parent.branchId && parent.branchId !== resolvedBranchId) {
            throw Errors.conflict('AREA_BRANCH_MISMATCH', 'A child area must belong to the same branch as its parent area.');
          }
        }
        const area = await tx.area.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: resolvedBranchId,
            parentId: input.parentId ?? null,
            name: input.name,
            code: input.code.toUpperCase(),
            areaType: input.areaType,
            sortOrder: input.sortOrder,
            latitude: input.latitude ?? null,
            longitude: input.longitude ?? null,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: resolvedBranchId,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'area.created',
          resourceType: 'area',
          resourceId: area.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            name: area.name,
            code: area.code,
            branchId: area.branchId,
            areaType: area.areaType,
            parentId: area.parentId,
          },
        });
        return area;
      });
      return { data: toArea(created) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('AREA_CODE_TAKEN', 'An area with this code already exists.');
      }
      throw error;
    }
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateAreaSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.area.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
      });
      if (!before) throw Errors.notFound('AREA_NOT_FOUND', 'Area not found.');

      let nextBranchId = before.branchId;
      if (input.branchId !== undefined && input.branchId !== before.branchId) {
        if (auth.branchId) {
          throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You cannot move an area to another branch.');
        }
        const branch = await tx.branch.findFirst({
          where: { id: input.branchId, tenantId: auth.tenantId! },
          select: { id: true },
        });
        if (!branch) throw Errors.badRequest('BRANCH_NOT_FOUND', 'The selected branch does not exist.');
        nextBranchId = branch.id;
      }

      if (input.parentId !== undefined && input.parentId !== before.parentId) {
        if (input.parentId !== null) {
          const targetParent = await tx.area.findFirst({
            where: { id: input.parentId, tenantId: auth.tenantId! },
            select: { id: true, branchId: true },
          });
          if (!targetParent) {
            throw Errors.badRequest('AREA_PARENT_NOT_FOUND', 'The selected parent area does not exist in this workspace.');
          }
          if (targetParent.branchId && nextBranchId && targetParent.branchId !== nextBranchId) {
            throw Errors.conflict('AREA_BRANCH_MISMATCH', 'A child area must belong to the same branch as its parent area.');
          }
        }
        const all = await tx.area.findMany({
          where: { tenantId: auth.tenantId! },
          select: { id: true, parentId: true },
        });
        const parentMap = new Map(all.map((a) => [a.id, a.parentId]));
        if (wouldCreateAreaCycle(parentMap, before.id, input.parentId)) {
          throw Errors.conflict(
            'AREA_CYCLE_DETECTED',
            'Cannot move an area under itself or one of its own descendants.',
          );
        }
      }

      const updated = await tx.area.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.branchId !== undefined ? { branchId: nextBranchId } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(input.areaType !== undefined ? { areaType: input.areaType } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
          ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: updated.branchId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'area.updated',
        resourceType: 'area',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before: {
            name: before.name,
            branchId: before.branchId,
            parentId: before.parentId,
            areaType: before.areaType,
            sortOrder: before.sortOrder,
            latitude: before.latitude,
            longitude: before.longitude,
            status: before.status,
          },
          after: {
            name: updated.name,
            branchId: updated.branchId,
            parentId: updated.parentId,
            areaType: updated.areaType,
            sortOrder: updated.sortOrder,
            latitude: updated.latitude,
            longitude: updated.longitude,
            status: updated.status,
          },
        },
      });
      return { data: toArea(updated) };
    });
  }

  async remove(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const area = await tx.area.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
      });
      if (!area) throw Errors.notFound('AREA_NOT_FOUND', 'Area not found.');

      const [childCount, groupCount, staffScopeCount, partnerAreaCount, packageRefCount, subscriberRefCount] =
        await Promise.all([
          tx.area.count({ where: { tenantId: auth.tenantId!, parentId: id } }),
          tx.areaGroupMember.count({ where: { tenantId: auth.tenantId!, areaId: id } }),
          tx.staffAreaScope.count({ where: { tenantId: auth.tenantId!, areaId: id } }),
          tx.partnerArea.count({ where: { tenantId: auth.tenantId!, areaId: id } }),
          tx.packageVersion.count({ where: { tenantId: auth.tenantId!, eligibleAreaIds: { has: id } } }),
          tx.subscriber.count({ where: { tenantId: auth.tenantId!, areaId: id } }),
        ]);

      const reasons: string[] = [];
      if (childCount > 0) reasons.push(`${childCount} child area(s)`);
      if (groupCount > 0) reasons.push(`${groupCount} area group link(s)`);
      if (staffScopeCount > 0) reasons.push(`${staffScopeCount} staff area scope(s)`);
      if (partnerAreaCount > 0) reasons.push(`${partnerAreaCount} partner area assignment(s)`);
      if (packageRefCount > 0) reasons.push(`${packageRefCount} package version eligibility rule(s)`);
      if (subscriberRefCount > 0) reasons.push(`${subscriberRefCount} subscriber(s)`);

      if (reasons.length > 0) {
        throw Errors.conflict(
          'AREA_HAS_DEPENDENCIES',
          `Cannot delete "${area.name}" because it is still referenced by ${reasons.join(', ')}. Reassign or remove those dependencies first.`,
        );
      }

      await tx.area.delete({ where: { id: area.id } });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'area.deleted',
        resourceType: 'area',
        resourceId: area.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { name: area.name, code: area.code, parentId: area.parentId },
      });
      return { data: { deleted: true, id: area.id } };
    });
  }

  // --- Area Groups ---

  async listGroups(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const groups = await tx.areaGroup.findMany({
        where: { tenantId: auth.tenantId! },
        include: { members: { select: { areaId: true } } },
        orderBy: [{ name: 'asc' }],
      });
      return {
        data: groups.map((g) => ({
          id: g.id,
          name: g.name,
          code: g.code,
          description: g.description,
          areaIds: g.members.map((m) => m.areaId),
          createdAt: g.createdAt.toISOString(),
          updatedAt: g.updatedAt.toISOString(),
        })),
      };
    });
  }

  async createGroup(auth: AuthContext, input: z.infer<typeof createAreaGroupSchema>) {
    const uniqueAreaIds = Array.from(new Set(input.areaIds));
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        if (uniqueAreaIds.length > 0) {
          const found = await tx.area.findMany({
            where: { tenantId: auth.tenantId!, id: { in: uniqueAreaIds } },
            select: { id: true },
          });
          if (found.length !== uniqueAreaIds.length) {
            throw Errors.badRequest('AREA_NOT_FOUND', 'One or more areas do not exist in this workspace.');
          }
        }
        const group = await tx.areaGroup.create({
          data: {
            tenantId: auth.tenantId!,
            name: input.name,
            code: input.code.toUpperCase(),
            description: input.description ?? null,
            ...(uniqueAreaIds.length > 0
              ? {
                  members: {
                    createMany: {
                      data: uniqueAreaIds.map((areaId) => ({ tenantId: auth.tenantId!, areaId })),
                      skipDuplicates: true,
                    },
                  },
                }
              : {}),
          },
          include: { members: { select: { areaId: true } } },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'area_group.created',
          resourceType: 'area_group',
          resourceId: group.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { name: group.name, code: group.code, areaIds: uniqueAreaIds },
        });
        return group;
      });
      return {
        data: {
          id: created.id,
          name: created.name,
          code: created.code,
          description: created.description,
          areaIds: created.members.map((m) => m.areaId),
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('AREA_GROUP_CODE_TAKEN', 'An area group with this code already exists.');
      }
      throw error;
    }
  }

  async updateGroup(auth: AuthContext, id: string, input: z.infer<typeof updateAreaGroupSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.areaGroup.findFirst({
        where: { id, tenantId: auth.tenantId! },
        include: { members: { select: { areaId: true } } },
      });
      if (!before) throw Errors.notFound('AREA_GROUP_NOT_FOUND', 'Area group not found.');

      let nextAreaIds: string[] | undefined;
      if (input.areaIds !== undefined) {
        nextAreaIds = Array.from(new Set(input.areaIds));
        if (nextAreaIds.length > 0) {
          const found = await tx.area.findMany({
            where: { tenantId: auth.tenantId!, id: { in: nextAreaIds } },
            select: { id: true },
          });
          if (found.length !== nextAreaIds.length) {
            throw Errors.badRequest('AREA_NOT_FOUND', 'One or more areas do not exist in this workspace.');
          }
        }
        await tx.areaGroupMember.deleteMany({ where: { tenantId: auth.tenantId!, areaGroupId: before.id } });
        if (nextAreaIds.length > 0) {
          await tx.areaGroupMember.createMany({
            data: nextAreaIds.map((areaId) => ({
              tenantId: auth.tenantId!,
              areaGroupId: before.id,
              areaId,
            })),
            skipDuplicates: true,
          });
        }
      }

      const updated = await tx.areaGroup.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        },
        include: { members: { select: { areaId: true } } },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'area_group.updated',
        resourceType: 'area_group',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          before: { name: before.name, areaIds: before.members.map((m) => m.areaId) },
          after: { name: updated.name, areaIds: updated.members.map((m) => m.areaId) },
        },
      });
      return {
        data: {
          id: updated.id,
          name: updated.name,
          code: updated.code,
          description: updated.description,
          areaIds: updated.members.map((m) => m.areaId),
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        },
      };
    });
  }

  async removeGroup(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const group = await tx.areaGroup.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!group) throw Errors.notFound('AREA_GROUP_NOT_FOUND', 'Area group not found.');
      await tx.areaGroup.delete({ where: { id: group.id } });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'area_group.deleted',
        resourceType: 'area_group',
        resourceId: group.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { name: group.name, code: group.code },
      });
      return { data: { deleted: true, id: group.id } };
    });
  }

  // --- Staff Area Scopes (independent of branch scope, §9.3) ---

  async getStaffScopes(auth: AuthContext, membershipId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const membership = await tx.userMembership.findFirst({
        where: { id: membershipId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true, branchId: true },
      });
      if (!membership) throw Errors.notFound('STAFF_NOT_FOUND', 'Staff membership not found.');
      const scopes = await tx.staffAreaScope.findMany({
        where: { tenantId: auth.tenantId!, membershipId },
        include: { area: { select: { id: true, name: true, code: true, areaType: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return {
        data: {
          membershipId: membership.id,
          branchId: membership.branchId,
          areaIds: scopes.map((s) => s.areaId),
          areas: scopes.map((s) => s.area),
        },
      };
    });
  }

  async setStaffScopes(auth: AuthContext, membershipId: string, input: z.infer<typeof setStaffAreaScopesSchema>) {
    const uniqueAreaIds = Array.from(new Set(input.areaIds));
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const membership = await tx.userMembership.findFirst({
        where: { id: membershipId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        select: { id: true, branchId: true },
      });
      if (!membership) throw Errors.notFound('STAFF_NOT_FOUND', 'Staff membership not found.');

      if (uniqueAreaIds.length > 0) {
        const found = await tx.area.findMany({
          where: { tenantId: auth.tenantId!, id: { in: uniqueAreaIds } },
          select: { id: true },
        });
        if (found.length !== uniqueAreaIds.length) {
          throw Errors.badRequest('AREA_NOT_FOUND', 'One or more areas do not exist in this workspace.');
        }
      }

      const beforeScopes = await tx.staffAreaScope.findMany({
        where: { tenantId: auth.tenantId!, membershipId },
        select: { areaId: true },
      });
      const beforeAreaIds = beforeScopes.map((s) => s.areaId);

      await tx.staffAreaScope.deleteMany({ where: { tenantId: auth.tenantId!, membershipId } });
      if (uniqueAreaIds.length > 0) {
        await tx.staffAreaScope.createMany({
          data: uniqueAreaIds.map((areaId) => ({
            tenantId: auth.tenantId!,
            membershipId,
            areaId,
          })),
          skipDuplicates: true,
        });
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'staff_area_scope.updated',
        resourceType: 'user_membership',
        resourceId: membershipId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          branchId: membership.branchId,
          beforeAreaIds,
          afterAreaIds: uniqueAreaIds,
        },
      });

      const updatedScopes = await tx.staffAreaScope.findMany({
        where: { tenantId: auth.tenantId!, membershipId },
        include: { area: { select: { id: true, name: true, code: true, areaType: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return {
        data: {
          membershipId,
          branchId: membership.branchId,
          areaIds: updatedScopes.map((s) => s.areaId),
          areas: updatedScopes.map((s) => s.area),
        },
      };
    });
  }
}
