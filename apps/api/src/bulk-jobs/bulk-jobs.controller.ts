import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import { BulkJobsService, previewBulkJobSchema, runBulkJobSchema } from './bulk-jobs.service';

const getBulkJobQuerySchema = z.object({
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});

@ApiTags('Bulk Operations')
@ApiCookieAuth('isp_session')
@Controller('bulk-jobs')
export class BulkJobsController {
  constructor(private readonly bulk: BulkJobsService) {}

  @Get()
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'List bulk jobs and summary counts' })
  list(@CurrentAuth() auth: AuthContext) {
    return this.bulk.list(auth);
  }

  @Get(':id')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Get bulk job summary, checkpoint, and item-level results' })
  getOne(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() rawQuery: Record<string, unknown>,
  ) {
    const q = parseWith(getBulkJobQuerySchema, rawQuery ?? {});
    return this.bulk.getOne(auth, id, q.status, q.limit);
  }

  @Post('preview')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Snapshot matching subscribers and preview affected count' })
  preview(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.bulk.preview(auth, parseWith(previewBulkJobSchema, body));
  }

  @Post(':id/run')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Execute a previewed bulk job in checkpointed batches' })
  run(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.bulk.run(auth, id, parseWith(runBulkJobSchema, body ?? {}));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Cancel remaining pending items while leaving completed items intact' })
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.bulk.cancel(auth, id);
  }
}
