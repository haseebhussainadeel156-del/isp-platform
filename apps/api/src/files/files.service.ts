import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { getEnv } from '@isp/config';
import { ALLOWED_UPLOAD_EXTENSIONS, ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from './files.constants';
import { LocalStorageDriver } from '@isp/storage';
import { writeAudit } from '@isp/audit';
import { AppError, Errors } from '../common/errors';
import type { AuthContext } from '../common/auth-context';
import { decodeCursor, listQuerySchema, paged } from '../common/pagination';
import { parseWith } from '../common/zod';
import { DatabaseService } from '../database/database.module';

export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

function sanitizeFilename(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'file';
  const cleaned = [...base]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f && ch !== '"';
    })
    .join('')
    .trim();
  return (cleaned.length > 0 ? cleaned : 'file').slice(0, 180);
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);
  private readonly storage: LocalStorageDriver;

  constructor(private readonly db: DatabaseService) {
    this.storage = new LocalStorageDriver(getEnv().STORAGE_LOCAL_DIR);
  }

  async upload(auth: AuthContext, file: UploadedFileLike | undefined, quarantine = false) {
    if (!file || !file.buffer) throw Errors.badRequest('FILE_REQUIRED', 'Choose a file to upload.');
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Files must be 5 MB or smaller.');
    }
    const filename = sanitizeFilename(file.originalname);
    const ext = path.extname(filename).toLowerCase();
    if (!ALLOWED_UPLOAD_TYPES.has(file.mimetype) || !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      throw Errors.badRequest(
        'FILE_TYPE_NOT_ALLOWED',
        'This file type is not allowed. Use PDF, PNG, JPEG, plain text or CSV.',
      );
    }

    const prefix = quarantine ? `quarantine/${auth.tenantId}` : auth.tenantId!;
    const storageKey = `${prefix}/${crypto.randomUUID()}`;
    await this.storage.save(storageKey, file.buffer);
    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

    try {
      const record = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const created = await tx.fileObject.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: auth.branchId ?? null,
            uploadedByUserId: auth.userId,
            filename,
            contentType: file.mimetype,
            sizeBytes: file.size,
            sha256,
            storageKey,
            status: quarantine ? 'QUARANTINED' : 'READY',
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: created.branchId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'file.uploaded',
          resourceType: 'file',
          resourceId: created.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { filename, contentType: file.mimetype, sizeBytes: file.size, sha256, status: created.status },
        });
        return created;
      });
      return { data: this.toDto(record) };
    } catch (error) {
      // Never leave an orphan file behind if the database write failed.
      await this.storage.delete(storageKey).catch(() => undefined);
      throw error;
    }
  }

  async list(auth: AuthContext, rawQuery: unknown) {
    const query = parseWith(listQuerySchema, rawQuery ?? {});
    const cursorId = query.cursor ? decodeCursor(query.cursor) : null;
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      if (cursorId) {
        const anchor = await tx.fileObject.findFirst({
          where: { id: cursorId, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
          select: { id: true },
        });
        if (!anchor)
          throw Errors.badRequest('INVALID_CURSOR', 'The page cursor is not valid. Start from the first page.');
      }
      const rows = await tx.fileObject.findMany({
        where: {
          status: { not: 'DELETED' },
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      return paged(
        rows.map((r) => this.toDto(r)),
        query.limit,
      );
    });
  }

  async download(auth: AuthContext, id: string) {
    const file = await this.db.withTenant(auth.tenantId!, async (tx) => {
      const record = await tx.fileObject.findFirst({
        where: { id, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
      });
      if (!record || record.status !== 'READY') {
        return { missing: true as const, status: record?.status ?? null };
      }
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: record.branchId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'file.downloaded',
        resourceType: 'file',
        resourceId: record.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { filename: record.filename },
      });
      return { missing: false as const, record };
    });

    if (file.missing) {
      // Write denied audit OUTSIDE the throwing transaction so PostgreSQL commits it.
      await writeAudit(this.db.admin, {
        tenantId: auth.tenantId,
        branchId: auth.branchId ?? null,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'file.download_denied',
        resourceType: 'file',
        resourceId: id,
        outcome: 'DENIED',
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { reason: !file.status ? 'not_found_or_foreign_tenant' : `status_${file.status.toLowerCase()}` },
      });
      throw Errors.notFound('FILE_NOT_FOUND', 'File not found.');
    }

    let buffer: Buffer;
    try {
      buffer = await this.storage.read(file.record.storageKey);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        this.logger.error(`Storage read failed for file ${file.record.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      throw Errors.notFound('FILE_CONTENT_MISSING', 'The stored file could not be found.');
    }
    return { record: file.record, buffer };
  }

  private toDto(r: {
    id: string;
    branchId: string | null;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    status: string;
    uploadedByUserId: string | null;
    createdAt: Date;
  }) {
    return {
      id: r.id,
      branchId: r.branchId,
      filename: r.filename,
      contentType: r.contentType,
      sizeBytes: r.sizeBytes,
      sha256: r.sha256,
      status: r.status,
      uploadedByUserId: r.uploadedByUserId,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
