import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import { SearchService, createSavedViewSchema } from './search.service';

@ApiTags('Global Search & Saved Views')
@ApiCookieAuth('isp_session')
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('search')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Scoped server-side global search across subscribers, packages, partners, and staff' })
  globalSearch(@CurrentAuth() auth: AuthContext, @Query('q') q = '') {
    return this.search.globalSearch(auth, q);
  }

  @Get('saved-views')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'List personal and in-scope shared saved views' })
  listSavedViews(@CurrentAuth() auth: AuthContext, @Query('entityType') entityType?: string) {
    return this.search.listSavedViews(auth, entityType);
  }

  @Post('saved-views')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Create a personal or shared saved view' })
  createSavedView(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.search.createSavedView(auth, parseWith(createSavedViewSchema, body));
  }

  @Delete('saved-views/:id')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Delete a saved view' })
  deleteSavedView(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.search.deleteSavedView(auth, id);
  }
}
