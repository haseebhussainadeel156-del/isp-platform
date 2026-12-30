import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { getEnv } from '@isp/config';
import { Prisma, type ImportRowExecStatus } from '@isp/database';
import {
  SUBSCRIBER_IMPORT_FIELD_DICTIONARY,
  SUBSCRIBER_IMPORT_HEADERS,
  SUBSCRIBER_IMPORT_TEMPLATE_VERSION,
  normalizeEmail,
  normalizeIdentityNumber,
  normalizePhone,
  parseCsv,
  serializeCsv,
} from '@isp/domain';
import { LocalStorageDriver } from '@isp/storage';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { DatabaseService } from '../database/database.module';

export const validateImportSchema = z.object({
  filename: z.string().trim().min(1).max(200).default('subscribers.csv'),
  csvContent: z.string().min(1).max(15_000_000),
  duplicatePolicy: z.enum(['REJECT', 'UPDATE', 'SKIP']).default('REJECT'),
  columnMapping: z.record(z.string()).default({}),
});

export const executeImportSchema = z.object({
  batchSize: z.number().int().min(1).max(250).default(100),
});

export const createExportSchema = z.object({
  status: z.enum(['PROSPECT', 'ACTIVE', 'SUSPENDED', 'TERMINATED']).optional(),
  areaId: z.string().uuid().optional(),
  ttlHours: z.number().int().min(1).max(168).default(24),
});

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function genRef(): string {
  return `SUB-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

@Injectable()
export class ImportsService {
  private readonly storage: LocalStorageDriver;

  constructor(private readonly db: DatabaseService) {
    this.storage = new LocalStorageDriver(getEnv().STORAGE_LOCAL_DIR);
  }

  getTemplate() {
    const csv = serializeCsv(SUBSCRIBER_IMPORT_HEADERS, [
      {
        display_name: 'Alice Khan',
        type: 'INDIVIDUAL',
        phone: '+923001234567',
        email: 'alice@example.com',
        identity_type: 'CNIC',
        identity_number: '42101-1234567-1',
        username: 'alice.ppp',
        area_code: '',
        branch_code: 'HQ',
        tags: 'fiber|vip',
        billing_type: 'PREPAID',
      },
    ]);
    return {
      data: {
        version: SUBSCRIBER_IMPORT_TEMPLATE_VERSION,
        headers: SUBSCRIBER_IMPORT_HEADERS,
        fieldDictionary: SUBSCRIBER_IMPORT_FIELD_DICTIONARY,
        sampleCsv: csv,
      },
    };
  }

  async listImports(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const jobs = await tx.importJob.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { data: jobs };
    });
  }

  async getImport(auth: AuthContext, jobId: string, execStatus?: string, limit = 100) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const job = await tx.importJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
      if (!job) throw Errors.notFound('IMPORT_JOB_NOT_FOUND', 'Import job not found.');
      const rows = await tx.importJobRow.findMany({
        where: {
          tenantId: auth.tenantId!,
          jobId: job.id,
          ...(execStatus ? { execStatus: execStatus as Prisma.EnumImportRowExecStatusFilter } : {}),
        },
        orderBy: { rowNumber: 'asc' },
        take: Math.min(Math.max(1, limit), 1000),
      });
      return { data: { job, rows } };
    });
  }

  async validateImport(auth: AuthContext, input: z.infer<typeof validateImportSchema>) {
    const rawBuffer = Buffer.from(input.csvContent, 'utf8');
    const sha256 = createHash('sha256').update(rawBuffer).digest('hex');
    const parsed = parseCsv(input.csvContent);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      throw Errors.validation('CSV file has no data rows.');
    }
    if (parsed.rows.length > 10_000) {
      throw Errors.validation('Maximum 10,000 rows per CSV import job.');
    }

    const storageKey = `imports/${auth.tenantId}/${randomUUID()}.csv`;
    await this.storage.save(storageKey, rawBuffer);

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const fileObj = await tx.fileObject.create({
        data: {
          tenantId: auth.tenantId!,
          uploadedByUserId: auth.userId,
          filename: input.filename,
          contentType: 'text/csv',
          sizeBytes: rawBuffer.byteLength,
          sha256,
          storageKey,
        },
      });

      const [areas, branches, existingSubs] = await Promise.all([
        tx.area.findMany({ where: { tenantId: auth.tenantId! }, select: { id: true, code: true } }),
        tx.branch.findMany({ where: { tenantId: auth.tenantId! }, select: { id: true, code: true } }),
        tx.subscriber.findMany({
          where: { tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
          select: { id: true, phoneNormalized: true, emailNormalized: true, identityNormalized: true },
        }),
      ]);
      const areaByCode = new Map(areas.map((a) => [a.code.toUpperCase(), a.id]));
      const branchByCode = new Map(branches.map((b) => [b.code.toUpperCase(), b.id]));
      const phoneSet = new Set(existingSubs.map((p) => p.phoneNormalized));
      const emailSet = new Set(existingSubs.map((p) => p.emailNormalized).filter((x): x is string => Boolean(x)));
      const idSet = new Set(existingSubs.map((p) => p.identityNormalized).filter((x): x is string => Boolean(x)));

      const mapCol = (target: string, raw: Record<string, string>) => {
        const mapped = input.columnMapping[target];
        return (mapped ? raw[mapped] : raw[target]) ?? '';
      };

      const job = await tx.importJob.create({
        data: {
          tenantId: auth.tenantId!,
          fileId: fileObj.id,
          filename: input.filename,
          fileSha256: sha256,
          templateVersion: SUBSCRIBER_IMPORT_TEMPLATE_VERSION,
          duplicatePolicy: input.duplicatePolicy,
          columnMapping: input.columnMapping as Prisma.InputJsonValue,
          status: 'VALIDATED',
          totalRows: parsed.rows.length,
          createdByUserId: auth.userId,
        },
      });

      let validRows = 0;
      let warningRows = 0;
      let invalidRows = 0;
      const seenPhonesInFile = new Set<string>();
      const seenEmailsInFile = new Set<string>();
      const seenIdsInFile = new Set<string>();
      const rowRecords: Prisma.ImportJobRowCreateManyInput[] = [];

      for (let i = 0; i < parsed.rows.length; i++) {
        const raw = parsed.rows[i];
        const rowNumber = i + 2; // 1-indexed including header row
        const errors: string[] = [];
        let hasWarning = false;

        const displayName = mapCol('display_name', raw).trim();
        const phone = mapCol('phone', raw).trim();
        const email = mapCol('email', raw).trim();
        const typeRaw = (mapCol('type', raw).trim() || 'INDIVIDUAL').toUpperCase();
        const billingTypeRaw = (mapCol('billing_type', raw).trim() || 'PREPAID').toUpperCase();
        const identityType = mapCol('identity_type', raw).trim() || null;
        const identityNumber = mapCol('identity_number', raw).trim() || null;
        const areaCode = mapCol('area_code', raw).trim().toUpperCase();
        const branchCode = mapCol('branch_code', raw).trim().toUpperCase();
        const tagsRaw = mapCol('tags', raw).trim();

        if (displayName.length < 2) errors.push('display_name must be at least 2 characters.');
        const phoneNorm = normalizePhone(phone);
        if (!phoneNorm || phoneNorm.replace(/\D/g, '').length < 5) {
          errors.push('phone is missing or invalid.');
        }
        if (email && !EMAIL_REGEX.test(email)) errors.push(`Invalid email "${email}".`);
        if (typeRaw !== 'INDIVIDUAL' && typeRaw !== 'BUSINESS') errors.push(`Invalid type "${typeRaw}".`);
        if (billingTypeRaw !== 'PREPAID' && billingTypeRaw !== 'POSTPAID') {
          errors.push(`Invalid billing_type "${billingTypeRaw}".`);
        }

        let areaId: string | null = null;
        if (areaCode) {
          areaId = areaByCode.get(areaCode) ?? null;
          if (!areaId) errors.push(`Unknown area_code "${areaCode}".`);
        }
        let branchId: string | null = auth.branchId ?? null;
        if (branchCode) {
          const resolved = branchByCode.get(branchCode);
          if (!resolved) {
            errors.push(`Unknown branch_code "${branchCode}".`);
          } else if (auth.branchId && resolved !== auth.branchId) {
            errors.push(`branch_code "${branchCode}" is outside your branch scope.`);
          } else {
            branchId = resolved;
          }
        }

        const emailNorm = normalizeEmail(email);
        const identityNorm = normalizeIdentityNumber(identityNumber);
        const dupFields: string[] = [];
        if (phoneNorm && (phoneSet.has(phoneNorm) || seenPhonesInFile.has(phoneNorm))) dupFields.push(`phone "${phoneNorm}"`);
        if (emailNorm && (emailSet.has(emailNorm) || seenEmailsInFile.has(emailNorm))) dupFields.push(`email "${emailNorm}"`);
        if (identityNorm && (idSet.has(identityNorm) || seenIdsInFile.has(identityNorm))) dupFields.push(`identity "${identityNorm}"`);

        if (dupFields.length > 0) {
          if (input.duplicatePolicy === 'REJECT') {
            errors.push(`Duplicate ${dupFields.join(', ')} (policy=REJECT).`);
          } else {
            hasWarning = true;
            errors.push(`Duplicate ${dupFields.join(', ')} will be ${input.duplicatePolicy.toLowerCase()}ed.`);
          }
        }
        if (phoneNorm) seenPhonesInFile.add(phoneNorm);
        if (emailNorm) seenEmailsInFile.add(emailNorm);
        if (identityNorm) seenIdsInFile.add(identityNorm);

        const validationStatus =
          errors.some((e) => !e.includes('will be update') && !e.includes('will be skip'))
            ? 'INVALID'
            : hasWarning
              ? 'WARNING'
              : 'VALID';

        if (validationStatus === 'INVALID') invalidRows++;
        else if (validationStatus === 'WARNING') warningRows++;
        else validRows++;

        const normalizedData = {
          displayName,
          type: typeRaw,
          phone,
          phoneNormalized: phoneNorm,
          email: email || null,
          emailNormalized: normalizeEmail(email),
          identityType,
          identityNumber,
          identityNormalized: normalizeIdentityNumber(identityNumber),
          areaId,
          branchId,
          billingType: billingTypeRaw,
          tags: tagsRaw ? tagsRaw.split('|').map((t) => t.trim()).filter(Boolean) : [],
        };

        rowRecords.push({
          tenantId: auth.tenantId!,
          jobId: job.id,
          rowNumber,
          rawData: raw as Prisma.InputJsonValue,
          normalizedData: normalizedData as Prisma.InputJsonValue,
          validationStatus,
          execStatus: 'PENDING',
          errors: errors as Prisma.InputJsonValue,
          idempotencyKey: `imp:${job.id}:row:${rowNumber}`,
        });
      }

      // Insert in bounded chunks
      for (let i = 0; i < rowRecords.length; i += 500) {
        await tx.importJobRow.createMany({ data: rowRecords.slice(i, i + 500) });
      }

      const updated = await tx.importJob.update({
        where: { id: job.id },
        data: { validRows, warningRows, invalidRows },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'import.validated',
        resourceType: 'import_job',
        resourceId: job.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          filename: input.filename,
          fileSha256: sha256,
          duplicatePolicy: input.duplicatePolicy,
          totalRows: updated.totalRows,
          validRows,
          warningRows,
          invalidRows,
        },
      });
      return { data: updated };
    });
  }

  async executeImport(auth: AuthContext, jobId: string, batchSize: number, failedOnly = false) {
    return this.runImportBatches(auth, jobId, batchSize, failedOnly);
  }

  private async runImportBatches(auth: AuthContext, jobId: string, batchSize: number, failedOnly: boolean) {
    const jobMeta = await this.db.withTenant(auth.tenantId!, async (tx) => {
      const job = await tx.importJob.findFirst({ where: { id: jobId, tenantId: auth.tenantId! } });
      if (!job) throw Errors.notFound('IMPORT_JOB_NOT_FOUND', 'Import job not found.');
      return tx.importJob.update({ where: { id: job.id }, data: { status: 'RUNNING' } });
    });

    const targetExecStatuses = failedOnly ? ['FAILED'] : ['PENDING'];

    while (true) {
      const more = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const rows = await tx.importJobRow.findMany({
          where: {
            tenantId: auth.tenantId!,
            jobId,
            execStatus: { in: targetExecStatuses as ImportRowExecStatus[] },
          },
          orderBy: { rowNumber: 'asc' },
          take: batchSize,
        });
        if (rows.length === 0) return false;

        for (const row of rows) {
          if (row.validationStatus === 'INVALID' && !failedOnly) {
            await tx.importJobRow.update({
              where: { id: row.id },
              data: {
                execStatus: 'FAILED',
                attempts: { increment: 1 },
                lastError: Array.isArray(row.errors) ? row.errors.join('; ') : 'Row failed validation.',
              },
            });
            continue;
          }

          const d = (row.normalizedData ?? {}) as {
            displayName: string;
            type: 'INDIVIDUAL' | 'BUSINESS';
            phone: string;
            phoneNormalized: string | null;
            email: string | null;
            emailNormalized: string | null;
            identityType: string | null;
            identityNumber: string | null;
            identityNormalized: string | null;
            areaId: string | null;
            branchId: string | null;
            billingType: 'PREPAID' | 'POSTPAID';
            tags: string[];
          };

          if (!d.displayName || d.displayName.length < 2 || !d.phoneNormalized) {
            await tx.importJobRow.update({
              where: { id: row.id },
              data: { execStatus: 'FAILED', attempts: { increment: 1 }, lastError: 'Invalid required fields.' },
            });
            continue;
          }

          try {
            const existing = await tx.subscriber.findFirst({
              where: {
                tenantId: auth.tenantId!,
                ...(auth.branchId ? { branchId: auth.branchId } : {}),
                OR: [
                  { phoneNormalized: d.phoneNormalized },
                  ...(d.emailNormalized ? [{ emailNormalized: d.emailNormalized }] : []),
                  ...(d.identityNormalized ? [{ identityNormalized: d.identityNormalized }] : []),
                ],
              },
              select: { id: true },
            });

            if (existing) {
              if (jobMeta.duplicatePolicy === 'SKIP') {
                await tx.importJobRow.update({
                  where: { id: row.id },
                  data: { execStatus: 'SKIPPED', subscriberId: existing.id, attempts: { increment: 1 }, lastError: null },
                });
              } else if (jobMeta.duplicatePolicy === 'UPDATE') {
                await tx.subscriber.update({
                  where: { id: existing.id },
                  data: {
                    displayName: d.displayName,
                    type: d.type,
                    email: d.email,
                    emailNormalized: d.emailNormalized,
                    identityType: d.identityType,
                    identityNumber: d.identityNumber,
                    identityNormalized: d.identityNormalized,
                    areaId: d.areaId,
                    ...(d.branchId ? { branchId: d.branchId } : {}),
                    billingType: d.billingType,
                    tags: d.tags,
                  },
                });
                await tx.importJobRow.update({
                  where: { id: row.id },
                  data: { execStatus: 'UPDATED', subscriberId: existing.id, attempts: { increment: 1 }, lastError: null },
                });
              } else {
                await tx.importJobRow.update({
                  where: { id: row.id },
                  data: {
                    execStatus: 'FAILED',
                    subscriberId: existing.id,
                    attempts: { increment: 1 },
                    lastError: 'Duplicate phone rejected.',
                  },
                });
              }
              continue;
            }

            const created = await tx.subscriber.create({
              data: {
                tenantId: auth.tenantId!,
                reference: genRef(),
                displayName: d.displayName,
                type: d.type,
                phone: d.phone,
                phoneNormalized: d.phoneNormalized,
                email: d.email,
                emailNormalized: d.emailNormalized,
                identityType: d.identityType,
                identityNumber: d.identityNumber,
                identityNormalized: d.identityNormalized,
                areaId: d.areaId,
                branchId: d.branchId,
                billingType: d.billingType,
                tags: d.tags,
                status: 'PROSPECT',
              },
            });
            await tx.importJobRow.update({
              where: { id: row.id },
              data: { execStatus: 'SUCCEEDED', subscriberId: created.id, attempts: { increment: 1 }, lastError: null },
            });
          } catch (err) {
            await tx.importJobRow.update({
              where: { id: row.id },
              data: {
                execStatus: 'FAILED',
                attempts: { increment: 1 },
                lastError: err instanceof Error ? err.message : 'Row import error.',
              },
            });
          }
        }
        return true;
      });
      if (!more) break;
    }

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const counts = await tx.importJobRow.groupBy({
        by: ['execStatus'],
        where: { tenantId: auth.tenantId!, jobId },
        _count: { _all: true },
      });
      const get = (s: string) => counts.find((c) => c.execStatus === s)?._count._all ?? 0;
      const importedRows = get('SUCCEEDED');
      const updatedRows = get('UPDATED');
      const skippedRows = get('SKIPPED');
      const failedRows = get('FAILED');
      const status =
        failedRows === 0
          ? 'COMPLETED'
          : importedRows + updatedRows + skippedRows === 0
            ? 'FAILED'
            : 'PARTIAL';

      const finished = await tx.importJob.update({
        where: { id: jobId },
        data: { importedRows, updatedRows, skippedRows, failedRows, status, completedAt: new Date() },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: failedOnly ? 'import.retried_failed' : 'import.executed',
        resourceType: 'import_job',
        resourceId: jobId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { status, importedRows, updatedRows, skippedRows, failedRows },
      });
      return { data: finished };
    });
  }

  // --- Exports (scope-checked, expiring, access-logged) ---

  async listExports(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const jobs = await tx.exportJob.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchScopeId: auth.branchId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return { data: jobs };
    });
  }

  async createSubscriberExport(auth: AuthContext, input: z.infer<typeof createExportSchema>) {
    const rows = await this.db.withTenant(auth.tenantId!, async (tx) => {
      return tx.subscriber.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.areaId ? { areaId: input.areaId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 25_000,
      });
    });

    const csv = serializeCsv(
      ['reference', 'display_name', 'type', 'status', 'phone', 'email', 'billing_type', 'tags', 'created_at'],
      rows.map((r) => ({
        reference: r.reference,
        display_name: r.displayName,
        type: r.type,
        status: r.status,
        phone: r.phone,
        email: r.email ?? '',
        billing_type: r.billingType,
        tags: r.tags.join('|'),
        created_at: r.createdAt.toISOString(),
      })),
    );
    const buffer = Buffer.from(csv, 'utf8');
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const storageKey = `exports/${auth.tenantId}/${randomUUID()}.csv`;
    await this.storage.save(storageKey, buffer);

    const expiresAt = new Date(Date.now() + input.ttlHours * 3_600_000);
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const fileObj = await tx.fileObject.create({
        data: {
          tenantId: auth.tenantId!,
          uploadedByUserId: auth.userId,
          filename: `subscribers-export-${new Date().toISOString().slice(0, 10)}.csv`,
          contentType: 'text/csv',
          sizeBytes: buffer.byteLength,
          sha256,
          storageKey,
        },
      });
      const job = await tx.exportJob.create({
        data: {
          tenantId: auth.tenantId!,
          entityType: 'SUBSCRIBERS',
          filterSnapshot: input as Prisma.InputJsonValue,
          branchScopeId: auth.branchId,
          status: 'READY',
          fileId: fileObj.id,
          rowCount: rows.length,
          expiresAt,
          createdByUserId: auth.userId,
          completedAt: new Date(),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'export.created',
        resourceType: 'export_job',
        resourceId: job.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { rowCount: rows.length, expiresAt: expiresAt.toISOString(), branchScopeId: auth.branchId },
      });
      return { data: job };
    });
  }

  async downloadExport(auth: AuthContext, exportId: string): Promise<{ filename: string; content: Buffer }> {
    const meta = await this.db.withTenant(auth.tenantId!, async (tx) => {
      const job = await tx.exportJob.findFirst({ where: { id: exportId, tenantId: auth.tenantId! } });
      if (!job) throw Errors.notFound('EXPORT_NOT_FOUND', 'Export job not found.');
      if (auth.branchId && job.branchScopeId !== auth.branchId) {
        throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You cannot download an export outside your branch scope.');
      }
      if (job.expiresAt < new Date() || job.status === 'EXPIRED') {
        await tx.exportJob.update({ where: { id: job.id }, data: { status: 'EXPIRED' } });
        throw Errors.conflict('EXPORT_EXPIRED', 'This export file has expired. Generate a new export.');
      }
      if (!job.fileId) throw Errors.notFound('EXPORT_FILE_MISSING', 'Export file is unavailable.');
      const file = await tx.fileObject.findFirst({ where: { id: job.fileId, tenantId: auth.tenantId! } });
      if (!file) throw Errors.notFound('EXPORT_FILE_MISSING', 'Export file is unavailable.');

      await tx.exportJob.update({
        where: { id: job.id },
        data: { downloadCount: { increment: 1 } },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'export.downloaded',
        resourceType: 'export_job',
        resourceId: job.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { rowCount: job.rowCount, fileId: file.id },
      });
      return file;
    });

    const content = await this.storage.read(meta.storageKey);
    return { filename: meta.filename, content };
  }
}
