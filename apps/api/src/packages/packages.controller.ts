import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  PackagesService,
  createPackageSchema,
  createPackageVersionSchema,
  updatePackageSchema,
  updatePackageVersionSchema,
} from './packages.service';

@ApiTags('Packages & Versioning')
@ApiCookieAuth('isp_session')
@Controller('packages')
export class PackagesController {
  constructor(private readonly packages: PackagesService) {}

  @Get()
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'List packages with recent versions' })
  list(@CurrentAuth() auth: AuthContext, @Query('includeArchived') includeArchived?: string) {
    return this.packages.list(auth, includeArchived === 'true');
  }

  @Get(':id')
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'Get package detail with full version history' })
  getOne(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.packages.getOne(auth, id);
  }

  @Get(':id/versions/:versionId')
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'Get a specific pinned package version snapshot' })
  getVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ) {
    return this.packages.getVersion(auth, id, versionId);
  }

  @Post()
  @RequirePermission('catalog.package.create')
  @ApiOperation({ summary: 'Create a package with initial draft v1' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.packages.create(auth, parseWith(createPackageSchema, body));
  }

  @Patch(':id')
  @RequirePermission('catalog.package.update')
  @ApiOperation({ summary: 'Update package metadata (visibility, enabled state, name)' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.packages.update(auth, id, parseWith(updatePackageSchema, body));
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('catalog.package.archive')
  @ApiOperation({ summary: 'Archive a package (disables new sales; keeps historical versions intact)' })
  archive(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.packages.archive(auth, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('catalog.package.archive')
  @ApiOperation({ summary: 'Restore an archived package and re-enable it' })
  restore(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.packages.restore(auth, id);
  }

  @Delete(':id')
  @RequirePermission('catalog.package.archive')
  @ApiOperation({ summary: 'Permanently delete a draft-only unused package (published/used packages must be archived)' })
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.packages.remove(auth, id);
  }

  @Post(':id/versions')
  @RequirePermission('catalog.package.update')
  @ApiOperation({ summary: 'Create a new draft version by cloning the published/latest version' })
  createVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.packages.createVersion(auth, id, parseWith(createPackageVersionSchema, body ?? {}));
  }

  @Patch(':id/versions/:versionId')
  @RequirePermission('catalog.package.update')
  @ApiOperation({ summary: 'Edit a draft package version (published snapshots are immutable)' })
  updateVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Body() body: unknown,
  ) {
    return this.packages.updateVersion(auth, id, versionId, parseWith(updatePackageVersionSchema, body));
  }

  @Post(':id/versions/:versionId/publish')
  @HttpCode(200)
  @RequirePermission('catalog.package.update')
  @ApiOperation({ summary: 'Publish a draft package version and freeze its immutable snapshot' })
  publishVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ) {
    return this.packages.publishVersion(auth, id, versionId);
  }
}
