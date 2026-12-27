import { Controller, Get } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, ROLE_TEMPLATES, resolveTemplatePermissions } from '@isp/rbac';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';

@ApiTags('Roles & permissions')
@ApiCookieAuth('isp_session')
@Controller()
export class RbacController {
  @Get('permissions')
  @RequirePermission('identity.role.read')
  @ApiOperation({ summary: 'List tenant permissions with caller ceiling flags (greys out non-assignable items)' })
  listPermissions(@CurrentAuth() auth: AuthContext): {
    data: Array<{
      code: string;
      family: string;
      label: string;
      assignable: boolean;
      reason: 'exceeds_parent_ceiling' | null;
    }>;
  } {
    const ceiling = auth.currentPermissions;
    return {
      data: PERMISSIONS.filter((p) => p.tenantScoped).map((p) => {
        const assignable = ceiling.has(p.code);
        return {
          code: p.code,
          family: p.family,
          label: p.label,
          assignable,
          reason: assignable ? null : 'exceeds_parent_ceiling',
        };
      }),
    };
  }

  @Get('role-templates')
  @RequirePermission('identity.role.read')
  @ApiOperation({ summary: 'List starter role templates clamped to the caller ceiling' })
  listRoleTemplates(@CurrentAuth() auth: AuthContext): {
    data: Array<{
      code: string;
      name: string;
      description: string;
      permissions: string[];
      assignablePermissions: string[];
      clampedPermissions: string[];
    }>;
  } {
    const ceiling = auth.currentPermissions;
    return {
      data: ROLE_TEMPLATES.map((t) => {
        const permissions = resolveTemplatePermissions(t);
        return {
          code: t.code,
          name: t.name,
          description: t.description,
          permissions,
          assignablePermissions: permissions.filter((code) => ceiling.has(code)),
          clampedPermissions: permissions.filter((code) => !ceiling.has(code)),
        };
      }),
    };
  }
}
