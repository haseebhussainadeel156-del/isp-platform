import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  ImportsService,
  createExportSchema,
  executeImportSchema,
  validateImportSchema,
} from './imports.service';

const getImportQuerySchema = z.object({
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'SKIPPED']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});

@ApiTags('Imports & Exports')
@ApiCookieAuth('isp_session')
@Controller()
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get('imports/template')
  @RequirePermission('subscriber.subscriber.import')
  @ApiOperation({ summary: 'Download versioned CSV import template and field dictionary' })
  template() {
    return this.imports.getTemplate();
  }

  @Get('imports')
  @RequirePermission('subscriber.subscriber.import')
  @ApiOperation({ summary: 'List subscriber import jobs' })
  listImports(@CurrentAuth() auth: AuthContext) {
    return this.imports.listImports(auth);
  }

  @Get('imports/:id')
  @RequirePermission('subscriber.subscriber.import')
  @ApiOperation({ summary: 'Get import job summary and per-row errors/status' })
  getImport(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() rawQuery: Record<string, unknown>,
  ) {
    const q = parseWith(getImportQuerySchema, rawQuery ?? {});
    return this.imports.getImport(auth, id, q.status, q.limit);
  }

  @Post('imports/validate')
  @RequirePermission('subscriber.subscriber.import')
  @ApiOperation({ summary: 'Store CSV in private storage and run validate-only dry run' })
  validate(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.imports.validateImport(auth, parseWith(validateImportSchema, body));
  }

  @Post('imports/:id/execute')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.import')
  @ApiOperation({ summary: 'Execute a validated import in bounded batches' })
  execute(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(executeImportSchema, body ?? {});
    return this.imports.executeImport(auth, id, input.batchSize, false);
  }

  @Post('imports/:id/retry-failed')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.import')
  @ApiOperation({ summary: 'Idempotently retry failed rows from an import job' })
  retryFailed(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(executeImportSchema, body ?? {});
    return this.imports.executeImport(auth, id, input.batchSize, true);
  }

  @Get('exports')
  @RequirePermission('subscriber.subscriber.export')
  @ApiOperation({ summary: 'List scoped subscriber export jobs' })
  listExports(@CurrentAuth() auth: AuthContext) {
    return this.imports.listExports(auth);
  }

  @Post('exports/subscribers')
  @RequirePermission('subscriber.subscriber.export')
  @ApiOperation({ summary: 'Generate a scope-checked, expiring CSV export of subscribers' })
  createExport(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.imports.createSubscriberExport(auth, parseWith(createExportSchema, body ?? {}));
  }

  @Get('exports/:id/download')
  @RequirePermission('subscriber.subscriber.export')
  @ApiOperation({ summary: 'Download a non-expired scoped export (access-logged)' })
  async downloadExport(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ) {
    const { filename, content } = await this.imports.downloadExport(auth, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    res.send(content);
  }
}
