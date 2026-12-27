import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { parseWith } from '../common/zod';
import { BranchesService, createBranchSchema, updateBranchSchema } from './branches.service';

@ApiTags('Branches')
@ApiCookieAuth('isp_session')
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  @RequirePermission('organization.branch.read')
  @ApiOperation({ summary: 'List branches (branch-scoped staff see only their own branch)' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.branches.list(auth, query);
  }

  @Post()
  @RequirePermission('organization.branch.create')
  @ApiOperation({ summary: 'Create a branch (tenant-wide staff only)' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.branches.create(auth, parseWith(createBranchSchema, body));
  }

  @Get(':id')
  @RequirePermission('organization.branch.read')
  @ApiOperation({ summary: 'Get one branch' })
  getOne(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.branches.getOne(auth, id);
  }

  @Patch(':id')
  @RequirePermission('organization.branch.update')
  @ApiOperation({ summary: 'Rename or deactivate a branch' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.branches.update(auth, id, parseWith(updateBranchSchema, body));
  }
}
