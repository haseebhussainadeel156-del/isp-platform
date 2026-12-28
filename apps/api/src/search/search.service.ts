import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import type { Prisma } from '@isp/database';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { DatabaseService } from '../database/database.module';

export const createSavedViewSchema = z.object({
  entityType: z.enum(['SUBSCRIBERS', 'PACKAGES', 'PARTNERS']),
  name: z.string().trim().min(2).max(100),
  scope: z.enum(['PERSONAL', 'SHARED_TENANT', 'SHARED_BRANCH']).default('PERSONAL'),
  filters: z.record(z.unknown()).default({}),
  columns: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
});

@Injectable()
export class SearchService {
  constructor(private readonly db: DatabaseService) {}

  async globalSearch(auth: AuthContext, rawQ: string) {
    const q = (rawQ ?? '').trim();
    if (q.length < 2) {
      return { data: { query: q, subscribers: [], packages: [], partners: [], staff: [] } };
    }
    const startedAt = Date.now();
    const canSub = auth.currentPermissions.has('subscriber.subscriber.read');
    const canPkg = auth.currentPermissions.has('catalog.package.read');
    const canPartner = auth.currentPermissions.has('partner.partner.read');
    const canStaff = auth.currentPermissions.has('identity.user.read');

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const [subscribers, packages, partners, staff] = await Promise.all([
        canSub
          ? tx.subscriber.findMany({
              where: {
                tenantId: auth.tenantId!,
                ...(auth.branchId ? { branchId: auth.branchId } : {}),
                OR: [
                  { displayName: { startsWith: q, mode: 'insensitive' } },
                  { reference: { startsWith: q, mode: 'insensitive' } },
                  { phoneNormalized: { contains: q.replace(/[^\d+]/g, '') || q } },
                ],
              },
              select: { id: true, reference: true, displayName: true, phone: true, status: true },
              take: 15,
            })
          : [],
        canPkg
          ? tx.package.findMany({
              where: {
                tenantId: auth.tenantId!,
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { code: { contains: q, mode: 'insensitive' } },
                ],
              },
              select: { id: true, code: true, name: true, serviceType: true, enabled: true },
              take: 10,
            })
          : [],
        canPartner
          ? tx.partner.findMany({
              where: {
                tenantId: auth.tenantId!,
                ...(auth.branchId ? { branchId: auth.branchId } : {}),
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { code: { contains: q, mode: 'insensitive' } },
                ],
              },
              select: { id: true, code: true, name: true, tier: true, status: true },
              take: 10,
            })
          : [],
        canStaff
          ? tx.userMembership.findMany({
              where: {
                tenantId: auth.tenantId!,
                ...(auth.branchId ? { branchId: auth.branchId } : {}),
                user: {
                  OR: [
                    { name: { contains: q, mode: 'insensitive' } },
                    { email: { contains: q, mode: 'insensitive' } },
                  ],
                },
              },
              select: {
                id: true,
                branchId: true,
                user: { select: { name: true, email: true } },
              },
              take: 10,
            })
          : [],
      ]);

      return {
        data: {
          query: q,
          tookMs: Date.now() - startedAt,
          subscribers,
          packages,
          partners,
          staff: staff.map((s) => ({
            membershipId: s.id,
            name: s.user.name,
            email: s.user.email,
            branchId: s.branchId,
          })),
        },
      };
    });
  }

  // --- Saved Views with explicit scope visibility ---

  async listSavedViews(auth: AuthContext, entityType?: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const orClauses: Prisma.SavedViewWhereInput[] = [
        { scope: 'PERSONAL', ownerUserId: auth.userId },
        { scope: 'SHARED_TENANT' },
      ];
      if (auth.branchId) {
        orClauses.push({ scope: 'SHARED_BRANCH', branchId: auth.branchId });
      } else {
        // Tenant-wide admins can see all branch-shared views inside their tenant
        orClauses.push({ scope: 'SHARED_BRANCH' });
      }
      const views = await tx.savedView.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(entityType ? { entityType: entityType as Prisma.EnumSavedViewEntityTypeFilter } : {}),
          OR: orClauses,
        },
        orderBy: [{ name: 'asc' }],
      });
      return { data: views };
    });
  }

  async createSavedView(auth: AuthContext, input: z.infer<typeof createSavedViewSchema>) {
    if (input.scope === 'SHARED_TENANT' && auth.branchId) {
      throw Errors.forbidden(
        'BRANCH_SCOPE_EXCEEDED',
        'Branch-scoped staff cannot publish tenant-wide shared views.',
      );
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const view = await tx.savedView.create({
        data: {
          tenantId: auth.tenantId!,
          entityType: input.entityType,
          name: input.name,
          scope: input.scope,
          ownerUserId: auth.userId,
          branchId: input.scope === 'SHARED_BRANCH' ? auth.branchId : null,
          filters: input.filters as Prisma.InputJsonValue,
          columns: input.columns,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'saved_view.created',
        resourceType: 'saved_view',
        resourceId: view.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { entityType: view.entityType, scope: view.scope, name: view.name },
      });
      return { data: view };
    });
  }

  async deleteSavedView(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const view = await tx.savedView.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!view) throw Errors.notFound('SAVED_VIEW_NOT_FOUND', 'Saved view not found.');
      if (view.ownerUserId !== auth.userId && auth.branchId) {
        throw Errors.forbidden('FORBIDDEN', 'You can only delete your own saved views.');
      }
      await tx.savedView.delete({ where: { id: view.id } });
      return { data: { deleted: true, id: view.id } };
    });
  }
}
