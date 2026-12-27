import { Controller, Get } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { DatabaseService } from '../database/database.module';

@ApiTags('Dashboard')
@ApiCookieAuth('isp_session')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: 'Summary cards for the signed-in staff member (respects branch scope and permissions)' })
  async summary(@CurrentAuth() auth: AuthContext) {
    if (auth.isPlatformOwner && !auth.isSwitchedPlatformContext) {
      const [tenants, staff] = await Promise.all([
        this.db.admin.tenant.count(),
        this.db.admin.user.count({ where: { isPlatformOwner: false } }),
      ]);
      return {
        data: {
          scope: 'platform' as const,
          tenant: null,
          counts: { tenants, staff },
          permissions: auth.currentPermissions.size,
          pendingRelogin: false,
          gainedPermissions: [] as string[],
        },
      };
    }

    const tenant = await this.db.admin.tenant.findUniqueOrThrow({
      where: { id: auth.tenantId! },
      select: { id: true, name: true, slug: true, status: true },
    });

    const counts = await this.db.withTenant(auth.tenantId!, async (tx) => {
      const branchScope = auth.branchId ? { id: auth.branchId } : {};
      const staffScope = auth.branchId ? { branchId: auth.branchId } : {};

      const branches = auth.currentPermissions.has('organization.branch.read')
        ? await tx.branch.count({ where: branchScope })
        : null;
      const staff = auth.currentPermissions.has('identity.user.read')
        ? await tx.userMembership.count({ where: staffScope })
        : null;
      const activeStaff = auth.currentPermissions.has('identity.user.read')
        ? await tx.userMembership.count({ where: { ...staffScope, status: 'ACTIVE' } })
        : null;
      const auditEvents = auth.currentPermissions.has('system.audit.read') ? await tx.auditEvent.count() : null;
      const files = auth.currentPermissions.has('system.file.read') ? await tx.fileObject.count() : null;
      return { branches, staff, activeStaff, auditEvents, files };
    });

    const gained = [...auth.currentPermissions].filter((p) => !auth.tokenPermissions.has(p)).sort();
    return {
      data: {
        scope: auth.branchId ? ('branch' as const) : ('tenant' as const),
        tenant,
        counts,
        permissions: auth.currentPermissions.size,
        pendingRelogin: gained.length > 0,
        gainedPermissions: gained,
      },
    };
  }
}
