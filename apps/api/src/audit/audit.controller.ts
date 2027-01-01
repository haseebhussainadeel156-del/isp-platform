import { Controller, Get, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { decodeCursor, listQuerySchema, paged } from '../common/pagination';
import { Errors } from '../common/errors';
import { parseWith } from '../common/zod';
import { DatabaseService } from '../database/database.module';

const auditQuerySchema = listQuerySchema.extend({
  branchId: z.string().uuid().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  outcome: z.enum(['SUCCESS', 'DENIED']).optional(),
  correlationId: z.string().trim().min(1).max(120).optional(),
  actorUserId: z.string().uuid().optional(),
  resourceType: z.string().trim().min(1).max(80).optional(),
  resourceId: z.string().trim().min(1).max(200).optional(),
});

@ApiTags('Audit trail')
@ApiCookieAuth('isp_session')
@Controller('audit')
export class AuditController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @RequirePermission('system.audit.read')
  @ApiOperation({ summary: 'Read this ISP workspace audit trail (newest first, cursor paginated)' })
  async list(@CurrentAuth() auth: AuthContext, @Query() rawQuery: Record<string, unknown>) {
    const query = parseWith(auditQuerySchema, rawQuery ?? {});
    const cursorId = query.cursor ? decodeCursor(query.cursor) : null;
    if (auth.branchId && query.branchId && query.branchId !== auth.branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view activity logs for your own branch.');
    }
    const branchScopeId = auth.branchId ?? query.branchId;
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      if (cursorId) {
        const anchor = await tx.auditEvent.findFirst({
          where: { id: cursorId, tenantId: auth.tenantId!, ...(branchScopeId ? { branchId: branchScopeId } : {}) },
          select: { id: true },
        });
        if (!anchor)
          throw Errors.badRequest('INVALID_CURSOR', 'The page cursor is not valid. Start from the first page.');
      }
      const rows = await tx.auditEvent.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(branchScopeId ? { branchId: branchScopeId } : {}),
          ...(query.action ? { action: query.action } : {}),
          ...(query.outcome ? { outcome: query.outcome } : {}),
          ...(query.correlationId ? { correlationId: query.correlationId } : {}),
          ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
          ...(query.resourceType ? { resourceType: query.resourceType } : {}),
          ...(query.resourceId ? { resourceId: query.resourceId } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      return paged(
        rows.map((e) => ({
          id: e.id,
          createdAt: e.createdAt.toISOString(),
          branchId: e.branchId,
          actorType: e.actorType,
          actorUserId: e.actorUserId,
          actorMembershipId: e.actorMembershipId,
          action: e.action,
          resourceType: e.resourceType,
          resourceId: e.resourceId,
          outcome: e.outcome,
          correlationId: e.correlationId,
          metadata: e.metadata,
        })),
        query.limit,
      );
    });
  }
}
