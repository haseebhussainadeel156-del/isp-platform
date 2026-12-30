import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { setAuthCookies } from '../auth/cookies';
import { CurrentAuth, PlatformOnly, clientIp, userAgentOf } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { parseWith } from '../common/zod';
import { TenantService, createTenantSchema, updateEntitlementSchema, updateTenantSchema, updateTenantTaxModeSchema } from './tenant.service';

const switchTenantSchema = z.object({
  tenantId: z.string().uuid('Provide a valid tenant ID.'),
  reason: z.string().trim().min(5, 'Provide a short reason for entering this workspace.').max(300),
});

@ApiTags('Platform (vendor only)')
@ApiCookieAuth('isp_session')
@Controller()
export class PlatformController {
  constructor(private readonly tenants: TenantService) {}

  @Post('tenants')
  @PlatformOnly()
  @ApiOperation({ summary: 'Create a new ISP workspace with an isolated owner and head office' })
  async createTenant(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Req() req: Request) {
    const input = parseWith(createTenantSchema, body);
    return this.tenants.createTenant(input, {
      userId: auth.userId,
      ip: clientIp(req),
      userAgent: userAgentOf(req),
      requestId: auth.requestId,
    });
  }

  @Get('platform/overview')
  @PlatformOnly()
  @ApiOperation({ summary: 'Cross-tenant platform overview metrics across all ISP workspaces' })
  async overview() {
    return this.tenants.platformOverview();
  }

  @Get('tenants')
  @PlatformOnly()
  @ApiOperation({ summary: 'List all ISP workspaces' })
  async listTenants(@Query() query: Record<string, unknown>) {
    return this.tenants.listTenants(query);
  }

  @Get('tenants/:id')
  @PlatformOnly()
  @ApiOperation({ summary: 'Get a single ISP workspace summary' })
  async getTenant(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.tenants.getTenant(id);
  }

  @Patch('tenants/:id')
  @PlatformOnly()
  @ApiOperation({ summary: 'Update ISP workspace name or status (suspending revokes active sessions)' })
  async updateTenant(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseWith(updateTenantSchema, body);
    return this.tenants.updateTenant(id, input, {
      userId: auth.userId,
      ip: clientIp(req),
      userAgent: userAgentOf(req),
      requestId: auth.requestId,
    });
  }

  @Get('tenants/:id/tax-mode')
  @PlatformOnly()
  @ApiOperation({ summary: 'Get Platform-Owner-controlled partner tax override mode (C-29)' })
  async getTenantTaxMode(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.tenants.getTenantTaxMode(id);
  }

  @Put('tenants/:id/tax-mode')
  @PlatformOnly()
  @ApiOperation({ summary: 'Set partner tax mode for a tenant: TENANT_ONLY or PARTNER_OVERRIDE (C-29)' })
  async setTenantTaxMode(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseWith(updateTenantTaxModeSchema, body);
    return this.tenants.setTenantTaxMode(id, input.mode, {
      userId: auth.userId,
      ip: clientIp(req),
      userAgent: userAgentOf(req),
      requestId: auth.requestId,
    });
  }

  @Get('tenants/:id/entitlements')
  @PlatformOnly()
  @ApiOperation({ summary: 'Get module entitlements for a specific ISP workspace' })
  async getTenantEntitlements(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.tenants.getTenantEntitlements(id);
  }

  @Put('tenants/:id/entitlements/:module')
  @PlatformOnly()
  @ApiOperation({ summary: 'Enable or disable a module entitlement for a specific ISP workspace (audited)' })
  async setTenantEntitlement(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('module') moduleName: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseWith(updateEntitlementSchema, body);
    return this.tenants.setTenantEntitlement(id, moduleName, input.value, {
      userId: auth.userId,
      ip: clientIp(req),
      userAgent: userAgentOf(req),
      requestId: auth.requestId,
    });
  }

  @Post('platform/switch-tenant')
  @HttpCode(200)
  @PlatformOnly()
  @ApiOperation({ summary: 'Audited Platform Owner context switch into a single active ISP workspace' })
  async switchTenant(
    @CurrentAuth() auth: AuthContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parseWith(switchTenantSchema, body);
    const result = await this.tenants.switchTenantContext(auth, input.tenantId, input.reason);
    setAuthCookies(res, result.token, result.csrfToken, result.expiresAt);
    return { data: result.data };
  }

  @Post('platform/exit-tenant')
  @HttpCode(200)
  @PlatformOnly()
  @ApiOperation({ summary: 'Exit a switched ISP workspace back to platform-level context (tenant_id NULL)' })
  async exitTenant(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const result = await this.tenants.exitTenantContext(auth);
    setAuthCookies(res, result.token, result.csrfToken, result.expiresAt);
    return { data: result.data };
  }

  @Get('platform/audit')
  @PlatformOnly()
  @ApiOperation({ summary: 'Platform-level audit trail across all workspaces' })
  async platformAudit(@Query() query: Record<string, unknown>) {
    return this.tenants.platformAudit(query);
  }
}
