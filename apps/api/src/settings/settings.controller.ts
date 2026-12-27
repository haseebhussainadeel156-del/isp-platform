import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@ApiCookieAuth('isp_session')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermission('system.settings.read')
  @ApiOperation({ summary: 'List typed tenant settings with defaults' })
  list(@CurrentAuth() auth: AuthContext) {
    return this.settings.list(auth);
  }

  @Get('entitlements')
  @RequirePermission('system.settings.read')
  @ApiOperation({ summary: 'List enabled platform modules for this tenant (vendor billing deferred per C-03)' })
  entitlements(@CurrentAuth() auth: AuthContext) {
    return this.settings.entitlements(auth);
  }

  @Put('entitlements/:module')
  @RequirePermission('system.settings.manage')
  @ApiOperation({ summary: 'Toggle a module entitlement flag for this tenant (audited)' })
  updateEntitlement(@CurrentAuth() auth: AuthContext, @Param('module') moduleName: string, @Body() body: unknown) {
    return this.settings.updateEntitlement(auth, moduleName, body);
  }

  @Get('branch/:branchId')
  @RequirePermission('system.settings.read')
  @ApiOperation({ summary: 'List typed branch-scoped settings with defaults' })
  listBranch(@CurrentAuth() auth: AuthContext, @Param('branchId', new ParseUUIDPipe()) branchId: string) {
    return this.settings.listBranch(auth, branchId);
  }

  @Put('branch/:branchId/:key')
  @RequirePermission('system.settings.manage')
  @ApiOperation({ summary: 'Update one typed branch-scoped setting (audited with before/after)' })
  updateBranch(
    @CurrentAuth() auth: AuthContext,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.settings.updateBranch(auth, branchId, key, body);
  }

  @Put(':key')
  @RequirePermission('system.settings.manage')
  @ApiOperation({ summary: 'Update one typed tenant setting or secret reference (raw secrets rejected)' })
  update(@CurrentAuth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.settings.update(auth, key, body);
  }
}
