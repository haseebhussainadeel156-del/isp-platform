import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import { TENANT_SETTING_DEFAULTS } from '@isp/config';
import { Prisma } from '@isp/database';
import {
  InvalidStateTransitionError,
  allowedAccountCommands,
  allowedServiceCommands,
  buildPeriodKey,
  buildRenewalIdempotencyKey,
  computeProratedActivation,
  computeRenewalExpiryWithCarryover,
  customDaysExpiry,
  nextRollingAnchorDate,
  type DurationUnit,
  normalizeEmail,
  normalizeIdentityNumber,
  normalizePhone,
  normalizeUsername,
  toCalendarDate,
  transitionAccountState,
  transitionServiceState,
  validateCustomFieldValues,
  type AccountTransitionCommand,
  type CurrencyRoundingPolicy,
  type CustomFieldDef,
  type ServiceLifecycleState,
  type ServiceTransitionCommand,
  type SubscriberAccountState,
} from '@isp/domain';
import { enqueueEvent } from '@isp/queue';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { decodeCursor, listQuerySchema, paged } from '../common/pagination';
import { isUniqueViolation } from '../common/prisma-errors';
import { parseWith } from '../common/zod';
import { BillingService } from '../billing/billing.service';
import { DatabaseService } from '../database/database.module';

export const addressSchema = z
  .object({
    line1: z.string().trim().max(200).optional(),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().max(100).optional(),
    region: z.string().trim().max(100).optional(),
    landmark: z.string().trim().max(150).optional(),
    postalCode: z.string().trim().max(32).optional(),
    country: z.string().trim().max(100).optional(),
  })
  .nullable()
  .optional();

export const createCustomFieldDefSchema = z.object({
  entityType: z.enum(['SUBSCRIBER', 'SERVICE']).default('SUBSCRIBER'),
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,40}$/, 'Use lowercase letters, digits, and underscores.'),
  label: z.string().trim().min(2).max(100),
  fieldType: z.enum(['TEXT', 'NUMBER', 'BOOLEAN', 'DATE', 'SELECT']),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  validationRegex: z.string().max(200).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

export const duplicateCheckSchema = z.object({
  phone: z.string().trim().optional().nullable(),
  email: z.string().trim().optional().nullable(),
  identityNumber: z.string().trim().optional().nullable(),
  username: z.string().trim().optional().nullable(),
  excludeSubscriberId: z.string().uuid().optional(),
});

export const initialServiceSchema = z.object({
  packageId: z.string().uuid(),
  packageVersionId: z.string().uuid().optional(),
  connectionType: z.enum(['PPPOE', 'HOTSPOT', 'STATIC_IP', 'DHCP', 'FTTH', 'OTHER']).optional(),
  username: z.string().trim().min(3).max(80),
  credentialRef: z.string().trim().max(200).nullable().optional(),
  nasGroupPlaceholder: z.string().trim().max(100).nullable().optional(),
  autoRenew: z.boolean().default(false),
  agreedMonthlyMinor: z.coerce.bigint().min(0n).optional(),
  invoiceBehavior: z
    .enum(['NONE_PHASE_2', 'DRAFT_INVOICE_PHASE_3', 'PAID_REQUIRED_PHASE_3'])
    .default('NONE_PHASE_2'),
  requestActivation: z.boolean().default(true),
  activationDays: z.number().int().min(1).max(365).optional(),
  customFields: z.record(z.unknown()).optional(),
});

export const updateServiceSchema = z
  .object({
    username: z.string().trim().min(3).max(80).optional(),
    connectionType: z.enum(['PPPOE', 'HOTSPOT', 'STATIC_IP', 'DHCP', 'FTTH', 'OTHER']).optional(),
    credentialRef: z.string().trim().max(200).nullable().optional(),
    nasGroupPlaceholder: z.string().trim().max(100).nullable().optional(),
    autoRenew: z.boolean().optional(),
    agreedMonthlyMinor: z.coerce.bigint().min(0n).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const createSubscriberSchema = z.object({
  type: z.enum(['INDIVIDUAL', 'BUSINESS']).default('INDIVIDUAL'),
  displayName: z.string().trim().min(2).max(150),
  legalName: z.string().trim().max(150).nullable().optional(),
  companyName: z.string().trim().max(150).nullable().optional(),
  phone: z.string().trim().min(5).max(40),
  secondaryPhone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal('')),
  identityType: z.string().trim().max(40).nullable().optional(),
  identityNumber: z.string().trim().max(80).nullable().optional(),
  preferredLanguage: z.string().trim().max(16).nullable().optional(),
  timezone: z.string().trim().max(64).nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  areaId: z.string().uuid().nullable().optional(),
  ownerMembershipId: z.string().uuid().nullable().optional(),
  partnerRef: z.string().uuid().nullable().optional(),
  acquisitionSource: z.string().trim().max(80).nullable().optional(),
  billingAddress: addressSchema,
  installAddress: addressSchema,
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  billingType: z.enum(['PREPAID', 'POSTPAID']).default('PREPAID'),
  taxExempt: z.boolean().default(false),
  creditTermsDays: z.number().int().min(0).max(365).default(0),
  depositMinor: z.coerce.bigint().min(0n).default(0n),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  customFields: z.record(z.unknown()).default({}),
  duplicateOverride: z.boolean().default(false),
  duplicateOverrideReason: z.string().trim().max(400).nullable().optional(),
  service: initialServiceSchema.optional(),
});

export const updateSubscriberSchema = z
  .object({
    displayName: z.string().trim().min(2).max(150).optional(),
    legalName: z.string().trim().max(150).nullable().optional(),
    companyName: z.string().trim().max(150).nullable().optional(),
    phone: z.string().trim().min(5).max(40).optional(),
    secondaryPhone: z.string().trim().max(40).nullable().optional(),
    email: z.string().trim().email().nullable().optional().or(z.literal('')),
    identityType: z.string().trim().max(40).nullable().optional(),
    identityNumber: z.string().trim().max(80).nullable().optional(),
    identityVerified: z.boolean().optional(),
    areaId: z.string().uuid().nullable().optional(),
    ownerMembershipId: z.string().uuid().nullable().optional(),
    partnerRef: z.string().uuid().nullable().optional(),
    billingAddress: addressSchema,
    installAddress: addressSchema,
    billingType: z.enum(['PREPAID', 'POSTPAID']).optional(),
    taxExempt: z.boolean().optional(),
    creditTermsDays: z.number().int().min(0).max(365).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
    customFields: z.record(z.unknown()).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const accountTransitionSchema = z.object({
  command: z.enum(['ACTIVATE', 'SUSPEND', 'RECONNECT', 'TERMINATE']),
  reason: z.string().trim().max(400).optional(),
});

export const activateServiceSchema = z.object({
  startAtIso: z.string().datetime({ offset: true }).optional(),
  endAtIso: z.string().datetime({ offset: true }).optional(),
  days: z.number().int().min(1).max(365).default(30),
  invoiceBehavior: z
    .enum(['NONE_PHASE_2', 'DRAFT_INVOICE_PHASE_3', 'PAID_REQUIRED_PHASE_3'])
    .default('NONE_PHASE_2'),
  isTrust: z.boolean().optional(),
  issueInvoice: z.boolean().optional(),
  previewOnly: z.boolean().default(false),
});

export const renewServiceSchema = z.object({
  periodStartIso: z.string().datetime({ offset: true }).optional(),
  days: z.number().int().min(1).max(365).default(30),
  idempotencyKey: z.string().trim().min(4).max(160).optional(),
});

export const serviceTransitionSchema = z.object({
  command: z.enum([
    'REQUEST_PROVISIONING',
    'MARK_PROVISIONED',
    'MARK_PROVISIONING_FAILED',
    'ENTER_GRACE',
    'EXIT_GRACE',
    'SUSPEND',
    'RECONNECT',
    'EXPIRE',
    'TERMINATE',
  ]),
  reason: z.string().trim().max(400).optional(),
  graceDays: z.number().int().min(1).max(90).optional(),
});

export const addNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  isInternal: z.boolean().default(true),
});

export const addDocumentSchema = z.object({
  fileId: z.string().uuid(),
  docType: z.string().trim().min(2).max(60),
  label: z.string().trim().min(2).max(150),
});

function toServiceDto(s: {
  id: string;
  subscriberId: string;
  packageId: string;
  packageVersionId: string;
  packageSnapshot: unknown;
  radiusPolicyVersionId: string | null;
  connectionType: string;
  username: string;
  nasGroupPlaceholder: string | null;
  status: string;
  provisionStatus: string;
  invoiceBehavior: string;
  billingCycleType: string;
  anchorDay: number | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
  autoRenew: boolean;
  agreedMonthlyMinor: bigint;
  currency: string;
  customFields: unknown;
  lastReconciledAt: Date | null;
  suspendedReason: string | null;
  terminatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  // Never return credentialRef plaintext in normal API responses (§10.1)
  return {
    id: s.id,
    subscriberId: s.subscriberId,
    packageId: s.packageId,
    packageVersionId: s.packageVersionId,
    packageSnapshot: s.packageSnapshot,
    radiusPolicyVersionId: s.radiusPolicyVersionId,
    connectionType: s.connectionType,
    username: s.username,
    nasGroupPlaceholder: s.nasGroupPlaceholder,
    status: s.status,
    allowedCommands: allowedServiceCommands(s.status as ServiceLifecycleState),
    provisionStatus: s.provisionStatus,
    invoiceBehavior: s.invoiceBehavior,
    billingCycleType: s.billingCycleType,
    anchorDay: s.anchorDay,
    currentPeriodStart: s.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
    graceEndsAt: s.graceEndsAt?.toISOString() ?? null,
    autoRenew: s.autoRenew,
    agreedMonthlyMinor: s.agreedMonthlyMinor.toString(),
    currency: s.currency,
    customFields: s.customFields,
    lastReconciledAt: s.lastReconciledAt?.toISOString() ?? null,
    suspendedReason: s.suspendedReason,
    terminatedAt: s.terminatedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

function toSubscriberSummary(sub: {
  id: string;
  reference: string;
  type: string;
  displayName: string;
  phone: string;
  email: string | null;
  status: string;
  branchId: string | null;
  areaId: string | null;
  ownerMembershipId: string | null;
  partnerRef: string | null;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
  _count?: { services: number };
}) {
  return {
    id: sub.id,
    reference: sub.reference,
    type: sub.type,
    displayName: sub.displayName,
    phone: sub.phone,
    email: sub.email,
    status: sub.status,
    allowedCommands: allowedAccountCommands(sub.status as SubscriberAccountState),
    branchId: sub.branchId,
    areaId: sub.areaId,
    ownerMembershipId: sub.ownerMembershipId,
    partnerRef: sub.partnerRef,
    tags: sub.tags,
    serviceCount: sub._count?.services ?? 0,
    createdAt: sub.createdAt.toISOString(),
    updatedAt: sub.updatedAt.toISOString(),
  };
}

const listSubscribersQuerySchema = listQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['PROSPECT', 'ACTIVE', 'SUSPENDED', 'TERMINATED']).optional(),
  branchId: z.string().uuid().optional(),
  areaId: z.string().uuid().optional(),
  partnerRef: z.string().uuid().optional(),
});

function generateReference(): string {
  const short = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `SUB-${short}`;
}

@Injectable()
export class SubscribersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly billing: BillingService,
  ) {}

  private scope(auth: AuthContext): Prisma.SubscriberWhereInput {
    return {
      tenantId: auth.tenantId!,
      ...(auth.branchId ? { branchId: auth.branchId } : {}),
      ...(auth.partnerScopeIds ? { partnerRef: { in: auth.partnerScopeIds } } : {}),
    };
  }

  private async validatePartnerRefTx(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    partnerRef: string | null | undefined,
    branchId?: string | null,
  ): Promise<void> {
    if (!partnerRef) {
      if (auth.partnerScopeIds) {
        throw Errors.forbidden(
          'PARTNER_REQUIRED',
          'Partner logins must assign subscribers to their own partner or a downline partner.',
        );
      }
      return;
    }
    if (auth.partnerScopeIds && !auth.partnerScopeIds.includes(partnerRef)) {
      throw Errors.forbidden(
        'PARTNER_SCOPE_EXCEEDED',
        'You cannot assign a subscriber to a partner outside your hierarchy.',
      );
    }
    const partner = await tx.partner.findFirst({
      where: { id: partnerRef, tenantId: auth.tenantId! },
      select: { id: true, name: true, status: true, branchId: true },
    });
    if (!partner) {
      throw Errors.badRequest('PARTNER_NOT_FOUND', 'Assigned partner does not exist in this workspace.');
    }
    if (partner.status !== 'ACTIVE') {
      throw Errors.conflict(
        'PARTNER_NOT_ACTIVE',
        `Cannot assign a subscriber to partner "${partner.name}" because it is ${partner.status}.`,
      );
    }
    if (branchId && partner.branchId && partner.branchId !== branchId) {
      throw Errors.conflict(
        'PARTNER_BRANCH_MISMATCH',
        `Partner "${partner.name}" belongs to a different branch than this customer.`,
      );
    }
  }

  private async validateAreaBranchTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    areaId: string | null | undefined,
    branchId: string | null | undefined,
  ): Promise<void> {
    if (!areaId) return;
    const area = await tx.area.findFirst({
      where: { id: areaId, tenantId },
      select: { id: true, name: true, branchId: true },
    });
    if (!area) {
      throw Errors.badRequest('AREA_NOT_FOUND', 'Selected service area does not exist in this workspace.');
    }
    if (branchId && area.branchId && area.branchId !== branchId) {
      throw Errors.conflict(
        'AREA_BRANCH_MISMATCH',
        `Area "${area.name}" belongs to a different branch than this customer.`,
      );
    }
  }

  // --- Custom Field Definitions ---

  async listCustomFields(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.customFieldDefinition.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: [{ entityType: 'asc' }, { sortOrder: 'asc' }, { key: 'asc' }],
      });
      return { data: rows };
    });
  }

  async createCustomField(auth: AuthContext, input: z.infer<typeof createCustomFieldDefSchema>) {
    if (input.fieldType === 'SELECT' && input.options.length === 0) {
      throw Errors.validation('SELECT custom fields require at least one option.');
    }
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const def = await tx.customFieldDefinition.create({
          data: {
            tenantId: auth.tenantId!,
            entityType: input.entityType,
            key: input.key,
            label: input.label,
            fieldType: input.fieldType,
            required: input.required,
            options: input.options,
            validationRegex: input.validationRegex ?? null,
            sortOrder: input.sortOrder,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'custom_field.created',
          resourceType: 'custom_field_definition',
          resourceId: def.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { entityType: def.entityType, key: def.key, fieldType: def.fieldType },
        });
        return def;
      });
      return { data: created };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('CUSTOM_FIELD_EXISTS', 'A custom field with this key already exists.');
      }
      throw error;
    }
  }

  // --- Duplicate Detection (F3) ---

  private async findDuplicatesTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    input: {
      phone?: string | null;
      email?: string | null;
      identityNumber?: string | null;
      username?: string | null;
      excludeSubscriberId?: string;
    },
  ) {
    const phoneNorm = normalizePhone(input.phone);
    const emailNorm = normalizeEmail(input.email);
    const idNorm = normalizeIdentityNumber(input.identityNumber);
    const userNorm = normalizeUsername(input.username);

    const orClauses: Prisma.SubscriberWhereInput[] = [];
    if (phoneNorm) orClauses.push({ phoneNormalized: phoneNorm });
    if (emailNorm) orClauses.push({ emailNormalized: emailNorm });
    if (idNorm) orClauses.push({ identityNormalized: idNorm });

    const matches: Array<{
      subscriberId: string;
      reference: string;
      displayName: string;
      matchedOn: string[];
    }> = [];
    const byId = new Map<string, { subscriberId: string; reference: string; displayName: string; matchedOn: Set<string> }>();

    if (orClauses.length > 0) {
      const subs = await tx.subscriber.findMany({
        where: {
          tenantId,
          ...(input.excludeSubscriberId ? { id: { not: input.excludeSubscriberId } } : {}),
          OR: orClauses,
        },
        select: {
          id: true,
          reference: true,
          displayName: true,
          phoneNormalized: true,
          emailNormalized: true,
          identityNormalized: true,
        },
        take: 25,
      });
      for (const s of subs) {
        const matchedOn = new Set<string>();
        if (phoneNorm && s.phoneNormalized === phoneNorm) matchedOn.add('phone');
        if (emailNorm && s.emailNormalized === emailNorm) matchedOn.add('email');
        if (idNorm && s.identityNormalized === idNorm) matchedOn.add('identityNumber');
        byId.set(s.id, { subscriberId: s.id, reference: s.reference, displayName: s.displayName, matchedOn });
      }
    }

    if (userNorm) {
      const svc = await tx.subscriberService.findFirst({
        where: { tenantId, usernameNormalized: userNorm },
        include: { subscriber: { select: { id: true, reference: true, displayName: true } } },
      });
      if (svc && svc.subscriberId !== input.excludeSubscriberId) {
        const existing = byId.get(svc.subscriberId);
        if (existing) {
          existing.matchedOn.add('username');
        } else {
          byId.set(svc.subscriberId, {
            subscriberId: svc.subscriber.id,
            reference: svc.subscriber.reference,
            displayName: svc.subscriber.displayName,
            matchedOn: new Set(['username']),
          });
        }
      }
    }

    for (const item of byId.values()) {
      matches.push({
        subscriberId: item.subscriberId,
        reference: item.reference,
        displayName: item.displayName,
        matchedOn: Array.from(item.matchedOn),
      });
    }
    return matches;
  }

  async checkDuplicates(auth: AuthContext, input: z.infer<typeof duplicateCheckSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const matches = await this.findDuplicatesTx(tx, auth.tenantId!, input);
      return { data: { hasDuplicates: matches.length > 0, matches } };
    });
  }

  // --- List & Create (F1 / F3) ---

  async list(auth: AuthContext, rawQuery: Record<string, unknown>) {
    const query = parseWith(listSubscribersQuerySchema, rawQuery ?? {});
    const search = query.q ?? '';
    const phoneDigits = normalizePhone(search);
    const cursorId = query.cursor ? decodeCursor(query.cursor) : null;

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const where: Prisma.SubscriberWhereInput = {
        ...this.scope(auth),
        ...(query.status ? { status: query.status } : {}),
        ...(!auth.branchId && query.branchId ? { branchId: query.branchId } : {}),
        ...(query.areaId ? { areaId: query.areaId } : {}),
        ...(query.partnerRef ? { partnerRef: query.partnerRef } : {}),
        ...(search
          ? {
              OR: [
                { displayName: { contains: search, mode: 'insensitive' } },
                { reference: { contains: search, mode: 'insensitive' } },
                { phone: { contains: search, mode: 'insensitive' } },
                ...(phoneDigits ? [{ phoneNormalized: { contains: phoneDigits } }] : []),
                { email: { contains: search, mode: 'insensitive' } },
                { identityNumber: { contains: search, mode: 'insensitive' } },
                { services: { some: { username: { contains: search, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      };
      const rows = await tx.subscriber.findMany({
        where,
        include: { _count: { select: { services: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      return paged(rows.map(toSubscriberSummary), query.limit);
    });
  }

  async create(auth: AuthContext, input: z.infer<typeof createSubscriberSchema>) {
    const cleanEmail = input.email === '' ? null : (input.email ?? null);
    const phoneNorm = normalizePhone(input.phone)!;
    const emailNorm = normalizeEmail(cleanEmail);
    const idNorm = normalizeIdentityNumber(input.identityNumber);

    const effectiveBranchId = auth.branchId ?? input.branchId ?? null;

    try {
      const result = await this.db.withTenant(auth.tenantId!, async (tx) => {
        // 1. Validate custom fields
        const cfDefs = await tx.customFieldDefinition.findMany({
          where: { tenantId: auth.tenantId!, entityType: 'SUBSCRIBER', enabled: true },
        });
        const cfResult = validateCustomFieldValues(cfDefs as unknown as CustomFieldDef[], input.customFields);
        if (!cfResult.ok) {
          throw Errors.validation('Some custom fields are invalid.', { fields: cfResult.errors });
        }

        // 2. Duplicate check (F3)
        const dupes = await this.findDuplicatesTx(tx, auth.tenantId!, {
          phone: input.phone,
          email: cleanEmail,
          identityNumber: input.identityNumber,
          username: input.service?.username,
        });

        let duplicateOverrideApplied = false;
        if (dupes.length > 0) {
          if (!input.duplicateOverride) {
            throw Errors.badRequest('DUPLICATE_SUBSCRIBER_DETECTED', 'Possible duplicate subscriber found.', {
              matches: dupes,
            });
          }
          if (!auth.currentPermissions.has('subscriber.subscriber.duplicate_override')) {
            throw Errors.forbidden(
              'DUPLICATE_OVERRIDE_FORBIDDEN',
              'You need subscriber.subscriber.duplicate_override permission to override duplicate warnings.',
            );
          }
          if (!input.duplicateOverrideReason?.trim()) {
            throw Errors.validation('A reason is required when overriding a duplicate subscriber warning.');
          }
          duplicateOverrideApplied = true;
        }

        // 3. Validate branch / area if provided
        if (effectiveBranchId) {
          const branch = await tx.branch.findFirst({ where: { id: effectiveBranchId, tenantId: auth.tenantId! } });
          if (!branch) throw Errors.badRequest('BRANCH_NOT_FOUND', 'Branch does not exist in this workspace.');
        }
        if (input.areaId) {
          const area = await tx.area.findFirst({ where: { id: input.areaId, tenantId: auth.tenantId! } });
          if (!area) throw Errors.badRequest('AREA_NOT_FOUND', 'Area does not exist in this workspace.');
        }

        // Enforce partner max customer limit strictly (even for ISP Owner) until limit is raised.
        if (input.partnerRef) {
          const ctrlRow = await tx.setting.findUnique({
            where: { tenantId_key: { tenantId: auth.tenantId!, key: `partner.${input.partnerRef}.controls` } },
            select: { value: true },
          });
          const val = ctrlRow?.value as { limitCustomersEnabled?: boolean; maxCustomers?: number | null } | undefined;
          if (val?.limitCustomersEnabled && typeof val.maxCustomers === 'number') {
            const curCount = await tx.subscriber.count({
              where: { tenantId: auth.tenantId!, partnerRef: input.partnerRef },
            });
            if (curCount >= val.maxCustomers) {
              throw Errors.conflict(
                'PARTNER_CUSTOMER_LIMIT_REACHED',
                `This partner has reached its customer limit (${curCount}/${val.maxCustomers}). Increase the limit in the partner's Permissions & Limits tab first.`,
              );
            }
          }
        }

        // 4. Create subscriber
        await this.validatePartnerRefTx(tx, auth, input.partnerRef, effectiveBranchId);
        await this.validateAreaBranchTx(tx, auth.tenantId!, input.areaId, effectiveBranchId);
        const sub = await tx.subscriber.create({
          data: {
            tenantId: auth.tenantId!,
            reference: generateReference(),
            type: input.type,
            displayName: input.displayName,
            legalName: input.legalName ?? null,
            companyName: input.companyName ?? null,
            phone: input.phone,
            phoneNormalized: phoneNorm,
            secondaryPhone: input.secondaryPhone ?? null,
            email: cleanEmail,
            emailNormalized: emailNorm,
            identityType: input.identityType ?? null,
            identityNumber: input.identityNumber ?? null,
            identityNormalized: idNorm,
            preferredLanguage: input.preferredLanguage ?? null,
            timezone: input.timezone ?? null,
            branchId: effectiveBranchId,
            areaId: input.areaId ?? null,
            ownerMembershipId: input.ownerMembershipId ?? auth.membershipId,
            partnerRef: input.partnerRef ?? null,
            acquisitionSource: input.acquisitionSource ?? null,
            billingAddress: (input.billingAddress ?? Prisma.DbNull) as Prisma.InputJsonValue,
            installAddress: (input.installAddress ?? Prisma.DbNull) as Prisma.InputJsonValue,
            latitude: input.latitude ?? null,
            longitude: input.longitude ?? null,
            billingType: input.billingType,
            taxExempt: input.taxExempt,
            creditTermsDays: input.creditTermsDays,
            depositMinor: input.depositMinor,
            status: 'PROSPECT',
            tags: Array.from(new Set(input.tags)),
            customFields: cfResult.values as Prisma.InputJsonValue,
          },
        });

        // 5. Optional initial service with pinned package version snapshot
        let service: ReturnType<typeof toServiceDto> | null = null;
        if (input.service) {
          const svc = await this.createServiceTx(tx, auth, sub.id, input.service);
          service = toServiceDto(svc);
        }

        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: duplicateOverrideApplied ? 'subscriber.created_duplicate_override' : 'subscriber.created',
          resourceType: 'subscriber',
          resourceId: sub.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            reference: sub.reference,
            displayName: sub.displayName,
            branchId: sub.branchId,
            areaId: sub.areaId,
            duplicateOverrideApplied,
            duplicateOverrideReason: duplicateOverrideApplied ? input.duplicateOverrideReason : null,
            matchedDuplicateIds: dupes.map((d) => d.subscriberId),
          },
        });

        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'subscriber',
          aggregateId: sub.id,
          type: 'subscriber.registered',
          correlationId: auth.requestId,
          payload: {
            subscriberId: sub.id,
            reference: sub.reference,
            branchId: sub.branchId,
            serviceId: service?.id ?? null,
          },
        });

        return { subscriber: sub, service };
      });

      return {
        data: {
          ...toSubscriberSummary({ ...result.subscriber, _count: { services: result.service ? 1 : 0 } }),
          services: result.service ? [result.service] : [],
        },
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('USERNAME_OR_REFERENCE_TAKEN', 'Service username or reference is already in use.');
      }
      throw error;
    }
  }

  private async createServiceTx(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    subscriberId: string,
    input: z.infer<typeof initialServiceSchema>,
  ) {
    const pkg = await tx.package.findFirst({
      where: { id: input.packageId, tenantId: auth.tenantId! },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
    if (!pkg) throw Errors.notFound('PACKAGE_NOT_FOUND', 'Package not found.');

    // If this customer belongs to a partner, require that partner to have this package assigned.
    const ownerSub = await tx.subscriber.findFirst({
      where: { id: subscriberId, tenantId: auth.tenantId! },
      select: { partnerRef: true },
    });
    if (ownerSub?.partnerRef) {
      const now = new Date();
      const assignment = await tx.resellerPackageAssignment.findFirst({
        where: {
          tenantId: auth.tenantId!,
          resellerRef: ownerSub.partnerRef,
          packageId: input.packageId,
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
        select: { id: true },
      });
      if (!assignment) {
        throw Errors.conflict(
          'PACKAGE_NOT_ASSIGNED_TO_PARTNER',
          'This package is not assigned to the selected partner. Assign it in the partner\'s Package Rates tab first.',
        );
      }
    }

    const targetVersion = input.packageVersionId
      ? pkg.versions.find((v) => v.id === input.packageVersionId)
      : (pkg.versions.find((v) => v.id === pkg.publishedVersionId) ?? pkg.versions[0]);
    if (!targetVersion) {
      throw Errors.badRequest('PACKAGE_VERSION_NOT_FOUND', 'Package version not found.');
    }

    const userNorm = normalizeUsername(input.username)!;
    const existingUser = await tx.subscriberService.findFirst({
      where: { tenantId: auth.tenantId!, usernameNormalized: userNorm },
      select: { id: true },
    });
    if (existingUser) {
      throw Errors.conflict('SERVICE_USERNAME_TAKEN', `Service username "${input.username}" is already in use.`);
    }

    const svcCfDefs = await tx.customFieldDefinition.findMany({
      where: { tenantId: auth.tenantId!, entityType: 'SERVICE', enabled: true },
    });
    const svcCf = validateCustomFieldValues(svcCfDefs as unknown as CustomFieldDef[], input.customFields);
    if (!svcCf.ok) {
      throw Errors.validation('Some service custom fields are invalid.', { fields: svcCf.errors });
    }

    const snapshot = targetVersion.snapshot ?? {
      packageId: pkg.id,
      packageCode: pkg.code,
      packageName: pkg.name,
      versionId: targetVersion.id,
      versionNumber: targetVersion.versionNumber,
      downloadKbps: targetVersion.downloadKbps,
      uploadKbps: targetVersion.uploadKbps,
      currency: targetVersion.currency,
      standardRetailMinor: targetVersion.standardRetailMinor.toString(),
    };

    const status: ServiceLifecycleState = input.requestActivation ? 'PENDING_PROVISIONING' : 'DRAFT';
    const service = await tx.subscriberService.create({
      data: {
        tenantId: auth.tenantId!,
        subscriberId,
        packageId: pkg.id,
        packageVersionId: targetVersion.id,
        packageSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        radiusPolicyVersionId: targetVersion.radiusPolicyVersionId,
        connectionType: input.connectionType ?? pkg.serviceType,
        username: input.username,
        usernameNormalized: userNorm,
        credentialRef: input.credentialRef ?? null,
        nasGroupPlaceholder: input.nasGroupPlaceholder ?? null,
        status,
        provisionStatus: input.requestActivation ? 'QUEUED' : 'NOT_REQUESTED',
        invoiceBehavior: input.invoiceBehavior,
        billingCycleType: targetVersion.billingCycleType,
        autoRenew: input.autoRenew,
        agreedMonthlyMinor: input.agreedMonthlyMinor ?? targetVersion.standardRetailMinor,
        currency: targetVersion.currency,
        customFields: svcCf.values as Prisma.InputJsonValue,
      },
    });

    if (input.requestActivation) {
      await tx.serviceStateHistory.create({
        data: {
          tenantId: auth.tenantId!,
          serviceId: service.id,
          command: 'REQUEST_PROVISIONING',
          fromState: 'DRAFT',
          toState: 'PENDING_PROVISIONING',
          reason: 'Initial activation queued (no network call in Phase 2)',
          actorUserId: auth.userId,
        },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'service',
        aggregateId: service.id,
        type: 'service.activation_requested',
        correlationId: auth.requestId,
        payload: {
          serviceId: service.id,
          subscriberId,
          packageVersionId: service.packageVersionId,
          invoiceBehavior: service.invoiceBehavior,
          days: input.activationDays ?? 30,
          moneyClaimed: false,
        },
      });
    }

    // Never log credentialRef in audit metadata (§10.1)
    await writeAudit(tx, {
      tenantId: auth.tenantId,
      actorType: 'USER',
      actorUserId: auth.userId,
      actorMembershipId: auth.membershipId,
      action: 'service.created',
      resourceType: 'subscriber_service',
      resourceId: service.id,
      ip: auth.ip,
      userAgent: auth.userAgent,
      correlationId: auth.requestId,
      metadata: {
        subscriberId,
        username: service.username,
        packageId: service.packageId,
        packageVersionId: service.packageVersionId,
        connectionType: service.connectionType,
        status: service.status,
      },
    });

    return service;
  }

  // --- F2: Subscriber 360° Profile ---

  async getProfile(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscriber.findFirst({
        where: { ...this.scope(auth), id },
        include: {
          services: {
            orderBy: { createdAt: 'desc' },
            include: {
              renewals: { orderBy: { createdAt: 'desc' }, take: 10 },
              history: { orderBy: { createdAt: 'desc' }, take: 20 },
            },
          },
          notes: { orderBy: { createdAt: 'desc' }, take: 50 },
          documents: { orderBy: { createdAt: 'desc' }, take: 50 },
        },
      });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');

      const resourceIds = [sub.id, ...sub.services.map((s) => s.id)];
      const [activity, area, branch] = await Promise.all([
        tx.auditEvent.findMany({
          where: { tenantId: auth.tenantId!, resourceId: { in: resourceIds } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        sub.areaId ? tx.area.findFirst({ where: { id: sub.areaId, tenantId: auth.tenantId! }, select: { id: true, name: true, code: true } }) : null,
        sub.branchId ? tx.branch.findFirst({ where: { id: sub.branchId, tenantId: auth.tenantId! }, select: { id: true, name: true, code: true } }) : null,
      ]);

      const [partner, invoices, payments] = await Promise.all([
        sub.partnerRef
          ? tx.partner.findFirst({
              where: { id: sub.partnerRef, tenantId: auth.tenantId! },
              select: { id: true, name: true, code: true, tier: true },
            })
          : null,
        tx.invoice.findMany({
          where: { tenantId: auth.tenantId!, subscriberId: sub.id },
          include: { allocations: { select: { amountMinor: true } } },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }),
        tx.payment.findMany({
          where: { tenantId: auth.tenantId!, subscriberId: sub.id },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }),
      ]);
      const openDueMinor = invoices
        .filter((i) => i.docType === 'INVOICE' && ['ISSUED', 'PARTIALLY_PAID'].includes(i.status))
        .reduce((sum, i) => {
          const paid = i.allocations.reduce((s, a) => s + a.amountMinor, 0n);
          return sum + (i.totalAmountMinor > paid ? i.totalAmountMinor - paid : 0n);
        }, 0n);

      return {
        data: {
          header: {
            id: sub.id,
            reference: sub.reference,
            displayName: sub.displayName,
            type: sub.type,
            status: sub.status,
            allowedCommands: allowedAccountCommands(sub.status as SubscriberAccountState),
            phone: sub.phone,
            email: sub.email,
            ownerMembershipId: sub.ownerMembershipId,
            partnerRef: sub.partnerRef,
            partner,
            branch,
            area,
            serviceSummary: {
              total: sub.services.length,
              active: sub.services.filter((s) => s.status === 'ACTIVE').length,
              suspended: sub.services.filter((s) => s.status === 'SUSPENDED').length,
              pending: sub.services.filter((s) => s.status === 'PENDING_PROVISIONING').length,
            },
            dueSummaryPlaceholder: {
              available: true,
              openDueMinor: openDueMinor.toString(),
              message:
                openDueMinor > 0n
                  ? `Open due: ${openDueMinor.toString()} (minor units)`
                  : 'No open dues',
            },
            freshnessAt: new Date().toISOString(),
          },
          overview: {
            legalName: sub.legalName,
            companyName: sub.companyName,
            secondaryPhone: sub.secondaryPhone,
            identityType: sub.identityType,
            identityNumber: sub.identityNumber,
            identityVerified: sub.identityVerified,
            preferredLanguage: sub.preferredLanguage,
            timezone: sub.timezone,
            billingAddress: sub.billingAddress,
            installAddress: sub.installAddress,
            latitude: sub.latitude,
            longitude: sub.longitude,
            billingType: sub.billingType,
            taxExempt: sub.taxExempt,
            creditTermsDays: sub.creditTermsDays,
            depositMinor: sub.depositMinor.toString(),
            tags: sub.tags,
            customFields: sub.customFields,
            acquisitionSource: sub.acquisitionSource,
            createdAt: sub.createdAt.toISOString(),
            updatedAt: sub.updatedAt.toISOString(),
          },
          services: sub.services.map((s) => ({
            ...toServiceDto(s),
            renewals: s.renewals.map((r) => ({
              id: r.id,
              idempotencyKey: r.idempotencyKey,
              periodKey: r.periodKey,
              periodStart: r.periodStart.toISOString(),
              periodEnd: r.periodEnd.toISOString(),
              days: r.days,
              amountMinor: r.amountMinor.toString(),
              currency: r.currency,
              createdAt: r.createdAt.toISOString(),
            })),
            history: s.history.map((h) => ({
              id: h.id,
              command: h.command,
              fromState: h.fromState,
              toState: h.toState,
              reason: h.reason,
              metadata: h.metadata,
              createdAt: h.createdAt.toISOString(),
            })),
          })),
          billing: {
            empty: invoices.length === 0 && payments.length === 0,
            message: invoices.length === 0 && payments.length === 0 ? 'No invoices or payments yet.' : `${invoices.length} invoice(s), ${payments.length} payment(s)`,
            openDueMinor: openDueMinor.toString(),
            invoices: invoices.map((i) => ({
              id: i.id,
              invoiceNumber: i.invoiceNumber,
              arising: i.arising,
              status: i.status,
              totalAmountMinor: i.totalAmountMinor.toString(),
              currency: i.currency,
              dueDate: i.dueDate.toISOString().slice(0, 10),
            })),
            payments: payments.map((pm) => ({
              id: pm.id,
              receiptNumber: pm.receiptNumber,
              method: pm.method,
              amountMinor: pm.amountMinor.toString(),
              currency: pm.currency,
              paymentDate: pm.paymentDate.toISOString().slice(0, 10),
            })),
          },
          usage: { empty: true, message: 'RADIUS accounting and usage charts launch in Phase 4.' },
          tickets: { empty: true, message: 'Support tickets launch in a later phase.' },
          documents: sub.documents.map((d) => ({
            id: d.id,
            fileId: d.fileId,
            docType: d.docType,
            label: d.label,
            verified: d.verified,
            verifiedAt: d.verifiedAt?.toISOString() ?? null,
            createdAt: d.createdAt.toISOString(),
          })),
          notes: sub.notes.map((n) => ({
            id: n.id,
            body: n.body,
            isInternal: n.isInternal,
            authorUserId: n.authorUserId,
            createdAt: n.createdAt.toISOString(),
          })),
          activity: activity.map((a) => ({
            id: a.id,
            action: a.action,
            resourceType: a.resourceType,
            resourceId: a.resourceId,
            outcome: a.outcome,
            metadata: a.metadata,
            createdAt: a.createdAt.toISOString(),
          })),
        },
      };
    });
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateSubscriberSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.subscriber.findFirst({ where: { ...this.scope(auth), id } });
      if (!before) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');

      let nextCustomFields: Prisma.InputJsonValue | undefined;
      if (input.customFields !== undefined) {
        const defs = await tx.customFieldDefinition.findMany({
          where: { tenantId: auth.tenantId!, entityType: 'SUBSCRIBER', enabled: true },
        });
        const cf = validateCustomFieldValues(defs as unknown as CustomFieldDef[], input.customFields);
        if (!cf.ok) throw Errors.validation('Some custom fields are invalid.', { fields: cf.errors });
        nextCustomFields = cf.values as Prisma.InputJsonValue;
      }

      const cleanEmail = input.email === '' ? null : input.email;
      const effectiveBranchId = before.branchId;
      if (input.partnerRef !== undefined) {
        await this.validatePartnerRefTx(tx, auth, input.partnerRef, effectiveBranchId);
      }
      if (input.areaId !== undefined) {
        await this.validateAreaBranchTx(tx, auth.tenantId!, input.areaId, effectiveBranchId);
      }
      const updated = await tx.subscriber.update({
        where: { id: before.id },
        data: {
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
          ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
          ...(input.phone !== undefined
            ? { phone: input.phone, phoneNormalized: normalizePhone(input.phone)! }
            : {}),
          ...(input.secondaryPhone !== undefined ? { secondaryPhone: input.secondaryPhone } : {}),
          ...(input.email !== undefined
            ? { email: cleanEmail ?? null, emailNormalized: normalizeEmail(cleanEmail ?? null) }
            : {}),
          ...(input.identityType !== undefined ? { identityType: input.identityType } : {}),
          ...(input.identityNumber !== undefined
            ? {
                identityNumber: input.identityNumber,
                identityNormalized: normalizeIdentityNumber(input.identityNumber),
              }
            : {}),
          ...(input.identityVerified !== undefined ? { identityVerified: input.identityVerified } : {}),
          ...(input.areaId !== undefined ? { areaId: input.areaId } : {}),
          ...(input.ownerMembershipId !== undefined ? { ownerMembershipId: input.ownerMembershipId } : {}),
          ...(input.partnerRef !== undefined ? { partnerRef: input.partnerRef } : {}),
          ...(input.billingAddress !== undefined
            ? { billingAddress: (input.billingAddress ?? Prisma.DbNull) as Prisma.InputJsonValue }
            : {}),
          ...(input.installAddress !== undefined
            ? { installAddress: (input.installAddress ?? Prisma.DbNull) as Prisma.InputJsonValue }
            : {}),
          ...(input.billingType !== undefined ? { billingType: input.billingType } : {}),
          ...(input.taxExempt !== undefined ? { taxExempt: input.taxExempt } : {}),
          ...(input.creditTermsDays !== undefined ? { creditTermsDays: input.creditTermsDays } : {}),
          ...(input.tags !== undefined ? { tags: Array.from(new Set(input.tags)) } : {}),
          ...(nextCustomFields !== undefined ? { customFields: nextCustomFields } : {}),
        },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'subscriber.updated',
        resourceType: 'subscriber',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          displayName: updated.displayName,
          ownerMembershipId: updated.ownerMembershipId,
          partnerRef: updated.partnerRef,
        },
      });

      return { data: toSubscriberSummary(updated) };
    });
  }

  async transitionAccount(auth: AuthContext, id: string, input: z.infer<typeof accountTransitionSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscriber.findFirst({ where: { ...this.scope(auth), id } });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');

      let nextState: SubscriberAccountState;
      try {
        nextState = transitionAccountState(
          sub.status as SubscriberAccountState,
          input.command as AccountTransitionCommand,
        );
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw Errors.conflict('INVALID_STATE_TRANSITION', err.message);
        }
        throw err;
      }

      const updated = await tx.subscriber.update({
        where: { id: sub.id },
        data: {
          status: nextState,
          ...(nextState === 'TERMINATED' ? { terminatedAt: new Date() } : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: `subscriber.${input.command.toLowerCase()}`,
        resourceType: 'subscriber',
        resourceId: sub.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { from: sub.status, to: nextState, reason: input.reason ?? null },
      });
      return { data: toSubscriberSummary(updated) };
    });
  }

  // --- Notes & Documents ---

  async addNote(auth: AuthContext, subscriberId: string, input: z.infer<typeof addNoteSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscriber.findFirst({ where: { ...this.scope(auth), id: subscriberId } });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
      const note = await tx.subscriberNote.create({
        data: {
          tenantId: auth.tenantId!,
          subscriberId: sub.id,
          authorUserId: auth.userId,
          body: input.body,
          isInternal: input.isInternal,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'subscriber.note_added',
        resourceType: 'subscriber',
        resourceId: sub.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { noteId: note.id, isInternal: note.isInternal },
      });
      return { data: note };
    });
  }

  async addDocument(auth: AuthContext, subscriberId: string, input: z.infer<typeof addDocumentSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscriber.findFirst({ where: { ...this.scope(auth), id: subscriberId } });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
      const file = await tx.fileObject.findFirst({ where: { id: input.fileId, tenantId: auth.tenantId! } });
      if (!file) throw Errors.notFound('FILE_NOT_FOUND', 'Referenced file does not exist in this workspace.');
      const doc = await tx.subscriberDocument.create({
        data: {
          tenantId: auth.tenantId!,
          subscriberId: sub.id,
          fileId: file.id,
          docType: input.docType,
          label: input.label,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'subscriber.document_attached',
        resourceType: 'subscriber',
        resourceId: sub.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { documentId: doc.id, docType: doc.docType, fileId: doc.fileId },
      });
      return { data: doc };
    });
  }

  async verifyDocument(auth: AuthContext, subscriberId: string, docId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const doc = await tx.subscriberDocument.findFirst({
        where: { id: docId, subscriberId, tenantId: auth.tenantId! },
      });
      if (!doc) throw Errors.notFound('DOCUMENT_NOT_FOUND', 'Document not found.');
      const updated = await tx.subscriberDocument.update({
        where: { id: doc.id },
        data: { verified: true, verifiedByUserId: auth.userId, verifiedAt: new Date() },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'subscriber.document_verified',
        resourceType: 'subscriber',
        resourceId: subscriberId,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { documentId: doc.id, docType: doc.docType },
      });
      return { data: updated };
    });
  }

  // --- Services & F4 Lifecycle ---

  async addService(auth: AuthContext, subscriberId: string, input: z.infer<typeof initialServiceSchema>) {
    try {
      const svc = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const sub = await tx.subscriber.findFirst({ where: { ...this.scope(auth), id: subscriberId } });
        if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
        return this.createServiceTx(tx, auth, sub.id, input);
      });
      return { data: toServiceDto(svc) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('SERVICE_USERNAME_TAKEN', 'Service username is already in use.');
      }
      throw error;
    }
  }

  async updateService(
    auth: AuthContext,
    subscriberId: string,
    serviceId: string,
    input: z.infer<typeof updateServiceSchema>,
  ) {
    try {
      const updated = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const svc = await tx.subscriberService.findFirst({
          where: {
            id: serviceId,
            subscriberId,
            tenantId: auth.tenantId!,
            subscriber: { ...(auth.branchId ? { branchId: auth.branchId } : {}) },
          },
        });
        if (!svc) throw Errors.notFound('SERVICE_NOT_FOUND', 'Service not found for subscriber.');
        if (svc.status === 'TERMINATED') {
          throw Errors.conflict('INVALID_STATE_TRANSITION', 'Cannot edit a terminated service.');
        }

        const nextUsername = input.username !== undefined ? input.username.trim() : undefined;
        const nextUsernameNormalized = nextUsername !== undefined ? normalizeUsername(nextUsername) : undefined;
        if (nextUsername !== undefined && !nextUsernameNormalized) {
          throw Errors.validation('PPPoE / service username must contain at least one letter or digit.');
        }
        const row = await tx.subscriberService.update({
          where: { id: svc.id },
          data: {
            ...(nextUsername !== undefined && nextUsernameNormalized
              ? { username: nextUsername, usernameNormalized: nextUsernameNormalized }
              : {}),
            ...(input.connectionType !== undefined ? { connectionType: input.connectionType } : {}),
            ...(input.credentialRef !== undefined ? { credentialRef: input.credentialRef } : {}),
            ...(input.nasGroupPlaceholder !== undefined ? { nasGroupPlaceholder: input.nasGroupPlaceholder } : {}),
            ...(input.autoRenew !== undefined ? { autoRenew: input.autoRenew } : {}),
            ...(input.agreedMonthlyMinor !== undefined ? { agreedMonthlyMinor: input.agreedMonthlyMinor } : {}),
          },
        });

        // Never log credentialRef plaintext in audit metadata (§10.1)
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'service.updated',
          resourceType: 'subscriber_service',
          resourceId: row.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            subscriberId,
            before: { username: svc.username, connectionType: svc.connectionType, autoRenew: svc.autoRenew },
            after: { username: row.username, connectionType: row.connectionType, autoRenew: row.autoRenew },
            credentialChanged: input.credentialRef !== undefined,
          },
        });
        return row;
      });
      return { data: toServiceDto(updated) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('SERVICE_USERNAME_TAKEN', 'This PPPoE / service username is already assigned to another customer.');
      }
      throw error;
    }
  }

  async activateService(
    auth: AuthContext,
    subscriberId: string,
    serviceId: string,
    input: z.infer<typeof activateServiceSchema>,
  ) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const svc = await tx.subscriberService.findFirst({
        where: { id: serviceId, subscriberId, tenantId: auth.tenantId!, subscriber: this.scope(auth) },
        include: { subscriber: { select: { partnerRef: true } } },
      });
      if (!svc) throw Errors.notFound('SERVICE_NOT_FOUND', 'Service not found.');
      if (svc.status === 'TERMINATED') {
        throw Errors.conflict('INVALID_STATE_TRANSITION', 'Cannot activate a terminated service.');
      }

      const startAt = input.startAtIso ? new Date(input.startAtIso) : new Date();
      const startCal = toCalendarDate(startAt, 'UTC');
      const anchor = startCal.day;
      let endAt: Date;
      let effectiveDays = input.days;
      if (input.endAtIso) {
        endAt = new Date(input.endAtIso);
        if (endAt <= startAt) {
          throw Errors.validation('Custom expiry date & time must be in the future.');
        }
        effectiveDays = Math.min(365, Math.max(1, Math.ceil((endAt.getTime() - startAt.getTime()) / 86_400_000)));
      } else {
        endAt =
          svc.billingCycleType === 'CALENDAR_MONTH'
            ? (() => {
                const nextCal = nextRollingAnchorDate(startCal, anchor, 1);
                return new Date(Date.UTC(nextCal.year, nextCal.month - 1, nextCal.day, startAt.getUTCHours(), startAt.getUTCMinutes()));
              })()
            : customDaysExpiry(startAt, input.days);
      }

      const [resellerAssign, customerAgreement, settingRows] = await Promise.all([
        svc.subscriber.partnerRef
          ? tx.resellerPackageAssignment.findFirst({
              where: {
                tenantId: auth.tenantId!,
                resellerRef: svc.subscriber.partnerRef,
                packageId: svc.packageId,
                effectiveFrom: { lte: startAt },
                OR: [{ effectiveTo: null }, { effectiveTo: { gt: startAt } }],
              },
              orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
              select: { wholesaleMinor: true, resellerRetailMinor: true },
            })
          : null,
        tx.customerPriceAgreement.findFirst({
          where: {
            tenantId: auth.tenantId!,
            subscriberRef: subscriberId,
            packageId: svc.packageId,
            effectiveFrom: { lte: startAt },
            AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gt: startAt } }] }],
          },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
          select: { agreedRetailMinor: true },
        }),
        tx.setting.findMany({
          where: {
            tenantId: auth.tenantId!,
            key: { in: ['billing.currency_decimals', 'billing.enforce_price_step', 'billing.price_step'] },
          },
        }),
      ]);

      const settingsMap = new Map(settingRows.map((s) => [s.key, s.value]));
      const rawStep = settingsMap.get('billing.price_step');
      const policy: CurrencyRoundingPolicy = {
        currency: svc.currency,
        decimals:
          typeof settingsMap.get('billing.currency_decimals') === 'number'
            ? (settingsMap.get('billing.currency_decimals') as number)
            : TENANT_SETTING_DEFAULTS['billing.currency_decimals'],
        enforceStep:
          typeof settingsMap.get('billing.enforce_price_step') === 'boolean'
            ? (settingsMap.get('billing.enforce_price_step') as boolean)
            : TENANT_SETTING_DEFAULTS['billing.enforce_price_step'],
        priceStepMinor: BigInt(
          typeof rawStep === 'number' && Number.isInteger(rawStep) && rawStep >= 1
            ? rawStep
            : TENANT_SETTING_DEFAULTS['billing.price_step'],
        ),
      };

      const retailMonthly =
        customerAgreement?.agreedRetailMinor ??
        resellerAssign?.resellerRetailMinor ??
        svc.agreedMonthlyMinor;
      const priceLayer = customerAgreement
        ? 'CUSTOMER_AGREEMENT'
        : resellerAssign?.resellerRetailMinor !== null && resellerAssign?.resellerRetailMinor !== undefined
          ? 'RESELLER_RETAIL'
          : 'SERVICE_STANDARD';
      const wholesaleMonthly = resellerAssign?.wholesaleMinor ?? 0n;
      const proration = computeProratedActivation(retailMonthly, wholesaleMonthly, effectiveDays, policy);

      if (input.previewOnly) {
        return {
          data: {
            previewOnly: true,
            serviceId: svc.id,
            periodStart: startAt.toISOString(),
            periodEnd: endAt.toISOString(),
            days: effectiveDays,
            invoiceBehavior: input.invoiceBehavior,
            currency: svc.currency,
            priceLayer,
            estimatedProratedMinor: proration.exactRetailMinor.toString(),
            suggestedCustomerMinor: proration.suggestedCustomerMinor.toString(),
            estimatedWholesaleMinor: proration.walletDeductionMinor.toString(),
            floorApplied: proration.floorApplied,
            moneyMoved: input.invoiceBehavior !== 'NONE_PHASE_2',
          },
        };
      }

      // Wire real invoiceBehavior (§10.4): PAID_REQUIRED holds provisioning unless caller marks Trust or Paid (issueInvoice).
      let createdInvoice: { id: string; invoiceNumber: string; status: string } | null = null;
      const isTrust = Boolean(input.isTrust);
      const issueNow = isTrust || Boolean(input.issueInvoice) || input.invoiceBehavior === 'PAID_REQUIRED_PHASE_3';
      const holdForPayment = !isTrust && !input.issueInvoice && input.invoiceBehavior === 'PAID_REQUIRED_PHASE_3';
      if (isTrust || input.issueInvoice || input.invoiceBehavior === 'DRAFT_INVOICE_PHASE_3' || input.invoiceBehavior === 'PAID_REQUIRED_PHASE_3') {
        const periodKey = buildPeriodKey(startAt, endAt);
        const inv = await this.billing.createAndOptionallyIssueInvoiceTx(tx, auth, {
          subscriberId,
          partnerId: svc.subscriber.partnerRef ?? null,
          periodKey,
          arising: isTrust ? 'TRUST_ACTIVATION' : 'PAID_RENEWAL',
          dueDate: startAt.toISOString().slice(0, 10),
          notes: `${isTrust ? 'Trust activation' : 'Service activation'} (${svc.username}, ${effectiveDays}d)`,
          issueImmediately: issueNow,
          lines: [
            {
              description: `${isTrust ? 'Trust activation' : 'Service activation'}: ${svc.username} (${effectiveDays} day(s))`,
              quantity: 1,
              unitPriceMinor: proration.suggestedCustomerMinor,
              applicability: 'RECURRING',
            },
          ],
        });
        createdInvoice = { id: inv.id, invoiceNumber: inv.invoiceNumber, status: inv.status };
      }

      const nextState: ServiceLifecycleState = !holdForPayment
        ? 'ACTIVE'
        : (svc.status as ServiceLifecycleState);

      // Always deduct partner wholesale cost from the partner's wallet on activation (both Paid & Unpaid/Trust).
      let walletDebitedMinor = 0n;
      if (!holdForPayment && svc.subscriber.partnerRef && proration.walletDeductionMinor > 0n) {
        const walletRows = await tx.$queryRaw<
          Array<{ id: string; currency: string; available_balance_minor: bigint }>
        >`SELECT id, currency, available_balance_minor
          FROM "partner_wallets"
          WHERE "tenant_id" = ${auth.tenantId!}::uuid AND "partner_id" = ${svc.subscriber.partnerRef}::uuid
          FOR UPDATE`;
        const partnerWallet = walletRows[0];
        if (!partnerWallet) {
          throw Errors.notFound('WALLET_NOT_FOUND', 'Partner wallet was not found.');
        }
        if (partnerWallet.available_balance_minor < proration.walletDeductionMinor) {
          throw Errors.conflict(
            'INSUFFICIENT_WALLET_BALANCE',
            'Partner wallet does not have enough balance to activate this customer. Please add money to the partner wallet first.',
          );
        }
        await tx.partnerWallet.update({
          where: { id: partnerWallet.id },
          data: {
            availableBalanceMinor: { decrement: proration.walletDeductionMinor },
            version: { increment: 1 },
          },
        });
        await tx.walletJournalLine.create({
          data: {
            tenantId: auth.tenantId!,
            walletId: partnerWallet.id,
            entryGroupId: createdInvoice?.id ?? svc.id,
            lineType: 'WHOLESALE_DEBIT',
            amountMinor: -proration.walletDeductionMinor,
            currency: partnerWallet.currency,
            sourceEventKey: `actwd:${svc.id}:${startAt.getTime()}`,
            description: `${isTrust ? 'Trust activation' : 'Activation'}: ${svc.username} (${effectiveDays}d)`,
          },
        });
        walletDebitedMinor = proration.walletDeductionMinor;
      }

      const updated = await tx.subscriberService.update({
        where: { id: svc.id },
        data: {
          status: nextState,
          provisionStatus: holdForPayment ? 'NOT_REQUESTED' : 'SUCCEEDED',
          invoiceBehavior: input.invoiceBehavior,
          currentPeriodStart: startAt,
          currentPeriodEnd: endAt,
          anchorDay: svc.billingCycleType === 'CALENDAR_MONTH' ? anchor : null,
        },
      });

      if (!holdForPayment) {
        const sub = await tx.subscriber.findFirst({ where: { id: subscriberId, tenantId: auth.tenantId! } });
        if (sub && sub.status === 'PROSPECT') {
          await tx.subscriber.update({ where: { id: sub.id }, data: { status: 'ACTIVE' } });
        }
      }

      if (nextState !== svc.status) {
        await tx.serviceStateHistory.create({
          data: {
            tenantId: auth.tenantId!,
            serviceId: svc.id,
            command: !holdForPayment ? 'MARK_PROVISIONED' : 'REQUEST_PROVISIONING',
            fromState: svc.status,
            toState: nextState,
            reason: `Activated for ${input.days} day(s); invoiceBehavior=${input.invoiceBehavior}${createdInvoice ? `; invoice=${createdInvoice.invoiceNumber}` : ''}`,
            actorUserId: auth.userId,
          },
        });
      }

      if (!holdForPayment) {
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'service',
          aggregateId: svc.id,
          type: 'service.activation_requested',
          correlationId: auth.requestId,
          payload: {
            serviceId: svc.id,
            subscriberId,
            periodStart: startAt.toISOString(),
            periodEnd: endAt.toISOString(),
            days: input.days,
            invoiceBehavior: input.invoiceBehavior,
            invoiceId: createdInvoice?.id ?? null,
            moneyMoved: Boolean(createdInvoice),
          },
        });
      }
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'service.activated',
        resourceType: 'subscriber_service',
        resourceId: svc.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          periodStart: startAt.toISOString(),
          periodEnd: endAt.toISOString(),
          days: input.days,
          invoiceBehavior: input.invoiceBehavior,
          invoiceId: createdInvoice?.id ?? null,
          priceLayer,
          suggestedCustomerMinor: proration.suggestedCustomerMinor.toString(),
          walletDebitedMinor: walletDebitedMinor.toString(),
          heldForPayment: holdForPayment,
        },
      });

      return {
        data: {
          service: toServiceDto(updated),
          invoiceId: createdInvoice?.id ?? null,
          invoiceNumber: createdInvoice?.invoiceNumber ?? null,
          invoiceStatus: createdInvoice?.status ?? null,
          heldForPayment: holdForPayment,
          proration: {
            priceLayer,
            estimatedProratedMinor: proration.exactRetailMinor.toString(),
            suggestedCustomerMinor: proration.suggestedCustomerMinor.toString(),
            estimatedWholesaleMinor: proration.walletDeductionMinor.toString(),
            floorApplied: proration.floorApplied,
            currency: svc.currency,
          },
          moneyMoved: Boolean(createdInvoice),
        },
      };
    });
  }

  async renewService(
    auth: AuthContext,
    subscriberId: string,
    serviceId: string,
    input: z.infer<typeof renewServiceSchema>,
  ) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const svc = await tx.subscriberService.findFirst({
        where: { id: serviceId, subscriberId, tenantId: auth.tenantId! },
      });
      if (!svc) throw Errors.notFound('SERVICE_NOT_FOUND', 'Service not found.');

      let nextState: ServiceLifecycleState;
      try {
        nextState = transitionServiceState(svc.status as ServiceLifecycleState, 'RENEW');
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw Errors.conflict('INVALID_STATE_TRANSITION', err.message);
        }
        throw err;
      }

      const periodStart = input.periodStartIso
        ? new Date(input.periodStartIso)
        : svc.currentPeriodEnd ?? new Date();
      const snap = (svc.packageSnapshot ?? {}) as Record<string, unknown>;
      let periodEnd: Date;
      if (
        (Boolean(snap.addRemainingDays) || Boolean(snap.fixedExpiryTimeEnabled)) &&
        input.periodStartIso &&
        svc.currentPeriodEnd &&
        svc.currentPeriodEnd > periodStart
      ) {
        const res = computeRenewalExpiryWithCarryover({
          renewAt: periodStart,
          durationValue: typeof snap.durationValue === 'number' && snap.durationValue >= 1 ? snap.durationValue : input.days,
          durationUnit:
            snap.durationUnit === 'HOUR' ||
            snap.durationUnit === 'DAY' ||
            snap.durationUnit === 'WEEK' ||
            snap.durationUnit === 'MONTH' ||
            snap.durationUnit === 'YEAR'
              ? (snap.durationUnit as DurationUnit)
              : 'DAY',
          addRemainingDays: Boolean(snap.addRemainingDays),
          lastActivatedPackageId: svc.packageId,
          renewingPackageId: svc.packageId,
          previousPeriodEnd: svc.currentPeriodEnd,
          fixedExpiryTime:
            snap.fixedExpiryTimeEnabled !== false && typeof snap.fixedExpiryTime === 'string'
              ? snap.fixedExpiryTime
              : null,
          accountingMode:
            snap.fixedExpiryAccountingEnabled !== false &&
            (snap.fixedExpiryAccounting === 'HOURLY' || snap.fixedExpiryAccounting === 'DAILY')
              ? snap.fixedExpiryAccounting
              : null,
        });
        periodEnd = res.finalExpiry;
      } else if (svc.billingCycleType === 'CALENDAR_MONTH' && input.days === 30) {
        const startCal = toCalendarDate(periodStart, 'UTC');
        const anchor = svc.anchorDay ?? startCal.day;
        const nextCal = nextRollingAnchorDate(startCal, anchor, 1);
        periodEnd = new Date(Date.UTC(nextCal.year, nextCal.month - 1, nextCal.day));
      } else {
        periodEnd = customDaysExpiry(periodStart, input.days);
      }

      const periodKey = buildPeriodKey(periodStart, periodEnd);
      const idempotencyKey = input.idempotencyKey ?? buildRenewalIdempotencyKey(svc.id, periodKey);

      // Fast-path idempotency check
      const existing = await tx.serviceRenewal.findFirst({
        where: {
          tenantId: auth.tenantId!,
          OR: [{ idempotencyKey }, { serviceId: svc.id, periodKey }],
        },
      });
      if (existing) {
        return {
          data: {
            idempotentReplay: true,
            renewal: {
              id: existing.id,
              idempotencyKey: existing.idempotencyKey,
              periodKey: existing.periodKey,
              periodStart: existing.periodStart.toISOString(),
              periodEnd: existing.periodEnd.toISOString(),
              days: existing.days,
              amountMinor: existing.amountMinor.toString(),
              currency: existing.currency,
            },
            service: toServiceDto(svc),
          },
        };
      }

      const proration = computeProratedActivation(
        svc.agreedMonthlyMinor,
        svc.agreedMonthlyMinor,
        input.days,
        { currency: svc.currency, decimals: 2, enforceStep: false, priceStepMinor: 1n },
      );

      let renewal;
      try {
        renewal = await tx.serviceRenewal.create({
          data: {
            tenantId: auth.tenantId!,
            serviceId: svc.id,
            idempotencyKey,
            periodKey,
            periodStart,
            periodEnd,
            days: input.days,
            amountMinor: proration.exactRetailMinor,
            currency: svc.currency,
            packageVersionId: svc.packageVersionId,
            createdByUserId: auth.userId,
          },
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          const raced = await tx.serviceRenewal.findFirst({
            where: { tenantId: auth.tenantId!, OR: [{ idempotencyKey }, { serviceId: svc.id, periodKey }] },
          });
          if (raced) {
            return {
              data: {
                idempotentReplay: true,
                renewal: {
                  id: raced.id,
                  idempotencyKey: raced.idempotencyKey,
                  periodKey: raced.periodKey,
                  periodStart: raced.periodStart.toISOString(),
                  periodEnd: raced.periodEnd.toISOString(),
                  days: raced.days,
                  amountMinor: raced.amountMinor.toString(),
                  currency: raced.currency,
                },
                service: toServiceDto(svc),
              },
            };
          }
        }
        throw err;
      }

      const updatedSvc = await tx.subscriberService.update({
        where: { id: svc.id },
        data: {
          status: nextState,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          graceEndsAt: null,
          suspendedReason: null,
        },
      });
      await tx.serviceStateHistory.create({
        data: {
          tenantId: auth.tenantId!,
          serviceId: svc.id,
          command: 'RENEW',
          fromState: svc.status,
          toState: nextState,
          reason: `Renewed for period ${periodKey} (money waits for Phase 3)`,
          metadata: { idempotencyKey, periodKey },
          actorUserId: auth.userId,
        },
      });
      await enqueueEvent(tx, {
        tenantId: auth.tenantId,
        aggregateType: 'service',
        aggregateId: svc.id,
        type: 'service.renewed',
        dedupeKey: idempotencyKey,
        correlationId: auth.requestId,
        payload: { serviceId: svc.id, subscriberId, periodKey, renewalId: renewal.id, moneyMoved: false },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'service.renewed',
        resourceType: 'subscriber_service',
        resourceId: svc.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { periodKey, idempotencyKey, days: input.days, renewalId: renewal.id },
      });

      return {
        data: {
          idempotentReplay: false,
          renewal: {
            id: renewal.id,
            idempotencyKey: renewal.idempotencyKey,
            periodKey: renewal.periodKey,
            periodStart: renewal.periodStart.toISOString(),
            periodEnd: renewal.periodEnd.toISOString(),
            days: renewal.days,
            amountMinor: renewal.amountMinor.toString(),
            currency: renewal.currency,
          },
          service: toServiceDto(updatedSvc),
        },
      };
    });
  }

  async transitionService(
    auth: AuthContext,
    subscriberId: string,
    serviceId: string,
    input: z.infer<typeof serviceTransitionSchema>,
  ) {
    // Enforce command-specific server-side permissions (F2: hidden ≠ authorized)
    const requiredByCommand: Record<string, string> = {
      REQUEST_PROVISIONING: 'subscriber.service.activate',
      MARK_PROVISIONED: 'subscriber.service.activate',
      MARK_PROVISIONING_FAILED: 'subscriber.service.activate',
      ENTER_GRACE: 'subscriber.service.suspend',
      EXIT_GRACE: 'subscriber.service.reconnect',
      SUSPEND: 'subscriber.service.suspend',
      RECONNECT: 'subscriber.service.reconnect',
      EXPIRE: 'subscriber.service.suspend',
      TERMINATE: 'subscriber.subscriber.terminate',
    };
    const needed = requiredByCommand[input.command];
    if (needed && !auth.currentPermissions.has(needed)) {
      throw Errors.forbidden('FORBIDDEN', `You need ${needed} permission to run ${input.command}.`);
    }

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const svc = await tx.subscriberService.findFirst({
        where: { id: serviceId, subscriberId, tenantId: auth.tenantId! },
      });
      if (!svc) throw Errors.notFound('SERVICE_NOT_FOUND', 'Service not found.');

      let nextState: ServiceLifecycleState;
      try {
        nextState = transitionServiceState(
          svc.status as ServiceLifecycleState,
          input.command as ServiceTransitionCommand,
        );
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          throw Errors.conflict('INVALID_STATE_TRANSITION', err.message);
        }
        throw err;
      }

      // On RECONNECT, re-evaluate current package, expiry & policy rather than blind reverse (§10.6).
      const reevaluation: Record<string, unknown> = {};
      if (input.command === 'RECONNECT') {
        const now = new Date();
        if (svc.currentPeriodEnd && svc.currentPeriodEnd < now) {
          throw Errors.conflict(
            'SERVICE_PERIOD_EXPIRED',
            'Cannot reconnect an expired service period. Renew the service first.',
          );
        }
        const pkg = await tx.package.findFirst({ where: { id: svc.packageId, tenantId: auth.tenantId! } });
        reevaluation.packageEnabled = pkg?.enabled ?? false;
        reevaluation.periodValid = true;
        reevaluation.checkedAt = now.toISOString();
      }

      const now = new Date();
      const updated = await tx.subscriberService.update({
        where: { id: svc.id },
        data: {
          status: nextState,
          ...(input.command === 'MARK_PROVISIONED' ? { provisionStatus: 'SUCCEEDED' } : {}),
          ...(input.command === 'MARK_PROVISIONING_FAILED' ? { provisionStatus: 'FAILED' } : {}),
          ...(input.command === 'REQUEST_PROVISIONING' ? { provisionStatus: 'QUEUED' } : {}),
          ...(input.command === 'ENTER_GRACE'
            ? { graceEndsAt: customDaysExpiry(now, input.graceDays ?? 3) }
            : {}),
          ...(input.command === 'EXIT_GRACE' || input.command === 'RECONNECT'
            ? { graceEndsAt: null, suspendedReason: null }
            : {}),
          ...(input.command === 'SUSPEND' ? { suspendedReason: input.reason ?? 'Suspended by staff' } : {}),
          ...(input.command === 'RECONNECT' ? { lastReconciledAt: now } : {}),
          ...(input.command === 'TERMINATE' ? { terminatedAt: now } : {}),
        },
      });

      await tx.serviceStateHistory.create({
        data: {
          tenantId: auth.tenantId!,
          serviceId: svc.id,
          command: input.command,
          fromState: svc.status,
          toState: nextState,
          reason: input.reason ?? null,
          metadata: (Object.keys(reevaluation).length > 0 ? reevaluation : Prisma.DbNull) as Prisma.InputJsonValue,
          actorUserId: auth.userId,
        },
      });

      const eventTypeMap: Partial<Record<ServiceTransitionCommand, string>> = {
        REQUEST_PROVISIONING: 'service.activation_requested',
        SUSPEND: 'service.suspension_requested',
        RECONNECT: 'service.reconnection_requested',
        TERMINATE: 'service.terminated',
      };
      const eventType = eventTypeMap[input.command];
      if (eventType) {
        await enqueueEvent(tx, {
          tenantId: auth.tenantId,
          aggregateType: 'service',
          aggregateId: svc.id,
          type: eventType,
          correlationId: auth.requestId,
          payload: { serviceId: svc.id, subscriberId, from: svc.status, to: nextState, reason: input.reason ?? null },
        });
      }

      // Sync subscriber account state cleanly when first provisioned or terminated
      if (input.command === 'MARK_PROVISIONED') {
        const sub = await tx.subscriber.findFirst({ where: { id: subscriberId, tenantId: auth.tenantId! } });
        if (sub && sub.status === 'PROSPECT') {
          await tx.subscriber.update({ where: { id: sub.id }, data: { status: 'ACTIVE' } });
        }
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: `service.${input.command.toLowerCase()}`,
        resourceType: 'subscriber_service',
        resourceId: svc.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { from: svc.status, to: nextState, reason: input.reason ?? null, reevaluation },
      });

      return { data: { service: toServiceDto(updated), reevaluation } };
    });
  }

  /**
   * Permanently deletes a customer ONLY if they have no financial history
   * (no invoices, no payments, no renewal notices, and no accounting entries).
   * Any assigned services, notes, and documents are removed together cleanly.
   * Otherwise returns a plain-language conflict asking the user to close the account instead.
   */
  async remove(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscriber.findFirst({
        where: {
          id,
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
          ...(auth.partnerScopeIds ? { partnerRef: { in: auth.partnerScopeIds } } : {}),
        },
      });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Customer not found.');

      const [invoiceCount, paymentCount, journalCount, noticeCount] = await Promise.all([
        tx.invoice.count({ where: { tenantId: auth.tenantId!, subscriberId: id } }),
        tx.payment.count({ where: { tenantId: auth.tenantId!, subscriberId: id } }),
        tx.journalLine.count({ where: { tenantId: auth.tenantId!, subscriberId: id } }),
        tx.renewalNotice.count({ where: { tenantId: auth.tenantId!, subscriberId: id } }),
      ]);

      const reasons: string[] = [];
      if (invoiceCount > 0) reasons.push(`${invoiceCount} invoice(s)`);
      if (paymentCount > 0) reasons.push(`${paymentCount} payment(s)`);
      if (noticeCount > 0) reasons.push(`${noticeCount} renewal notice(s)`);
      if (journalCount > 0) reasons.push('past accounting history');

      if (reasons.length > 0) {
        throw Errors.conflict(
          'SUBSCRIBER_HAS_HISTORY',
          `Cannot delete "${sub.displayName}" because they have ${reasons.join(', ')}. Close (Terminate) this account instead so your payment records stay safe.`,
        );
      }

      await tx.subscriberService.deleteMany({ where: { tenantId: auth.tenantId!, subscriberId: id } });
      await tx.subscriberNote.deleteMany({ where: { tenantId: auth.tenantId!, subscriberId: id } });
      await tx.subscriberDocument.deleteMany({ where: { tenantId: auth.tenantId!, subscriberId: id } });
      await tx.subscriber.delete({ where: { id: sub.id } });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'subscriber.deleted',
        resourceType: 'subscriber',
        resourceId: sub.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { reference: sub.reference, displayName: sub.displayName },
      });

      return { data: { deleted: true, id: sub.id } };
    });
  }
}
