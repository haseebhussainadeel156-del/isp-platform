import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  AreasService,
  createAreaGroupSchema,
  createAreaSchema,
  setStaffAreaScopesSchema,
  updateAreaGroupSchema,
  updateAreaSchema,
} from './areas.service';

@ApiTags('Areas & Geography')
@ApiCookieAuth('isp_session')
@Controller('areas')
export class AreasController {
  constructor(private readonly areas: AreasService) {}

  @Get()
  @RequirePermission('organization.area.read')
  @ApiOperation({ summary: 'List all areas (flat)' })
  list(@CurrentAuth() auth: AuthContext, @Query('branchId') branchId?: string) {
    const parsedBranchId = branchId ? parseWith(z.string().uuid(), branchId) : undefined;
    return this.areas.list(auth, parsedBranchId);
  }

  @Get('tree')
  @RequirePermission('organization.area.read')
  @ApiOperation({ summary: 'Get the nested area hierarchy tree' })
  tree(@CurrentAuth() auth: AuthContext, @Query('branchId') branchId?: string) {
    const parsedBranchId = branchId ? parseWith(z.string().uuid(), branchId) : undefined;
    return this.areas.tree(auth, parsedBranchId);
  }

  @Get('groups')
  @RequirePermission('organization.area.read')
  @ApiOperation({ summary: 'List operational area groups' })
  listGroups(@CurrentAuth() auth: AuthContext) {
    return this.areas.listGroups(auth);
  }

  @Post('groups')
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Create an operational area group' })
  createGroup(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.areas.createGroup(auth, parseWith(createAreaGroupSchema, body));
  }

  @Patch('groups/:id')
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Update an area group and its member areas' })
  updateGroup(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.areas.updateGroup(auth, id, parseWith(updateAreaGroupSchema, body));
  }

  @Delete('groups/:id')
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Delete an area group (areas themselves are preserved)' })
  removeGroup(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.areas.removeGroup(auth, id);
  }

  @Get('staff-scopes/:membershipId')
  @RequirePermission('organization.area.read')
  @ApiOperation({ summary: 'Get area scopes assigned to a staff membership (independent of branch scope)' })
  getStaffScopes(@CurrentAuth() auth: AuthContext, @Param('membershipId', new ParseUUIDPipe()) membershipId: string) {
    return this.areas.getStaffScopes(auth, membershipId);
  }

  @Put('staff-scopes/:membershipId')
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Replace area scopes assigned to a staff membership' })
  setStaffScopes(
    @CurrentAuth() auth: AuthContext,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() body: unknown,
  ) {
    return this.areas.setStaffScopes(auth, membershipId, parseWith(setStaffAreaScopesSchema, body));
  }

  @Post()
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Create an area node' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.areas.create(auth, parseWith(createAreaSchema, body));
  }

  @Patch(':id')
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Rename, reparent (cycle-checked), or update an area node' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.areas.update(auth, id, parseWith(updateAreaSchema, body));
  }

  @Delete(':id')
  @RequirePermission('organization.area.manage')
  @ApiOperation({ summary: 'Delete an area node if it has no dependencies' })
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.areas.remove(auth, id);
  }
}
