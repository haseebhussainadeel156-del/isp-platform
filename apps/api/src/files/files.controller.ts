import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { FilesService, type UploadedFileLike } from './files.service';
import { MAX_UPLOAD_BYTES } from './files.constants';

@ApiTags('Files')
@ApiCookieAuth('isp_session')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post()
  @RequirePermission('system.file.upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Upload a file (max 5 MB; PDF, PNG, JPEG, text or CSV)' })
  upload(@CurrentAuth() auth: AuthContext, @UploadedFile() file: UploadedFileLike | undefined) {
    return this.files.upload(auth, file);
  }

  @Get()
  @RequirePermission('system.file.read')
  @ApiOperation({ summary: 'List files in this ISP workspace' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.files.list(auth, query);
  }

  @Get(':id/download')
  @RequirePermission('system.file.read')
  @ApiOperation({ summary: 'Download a file (authorization is checked fresh on every download)' })
  async download(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { record, buffer } = await this.files.download(auth, id);
    const asciiName = record.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', record.contentType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(record.filename)}`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).send(buffer);
  }
}
