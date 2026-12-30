import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  BRANCH_SETTING_DEFAULTS,
  BRANCH_SETTING_KEYS,
  PLATFORM_MODULES,
  TENANT_SETTING_DEFAULTS,
  TENANT_SETTING_KEYS,
  entitlementSettingKey,
  isBranchSettingKey,
  isSecretSettingKey,
  isTenantSettingKey,
  resolveTenantEntitlements,
  validateBranchSettingValue,
  validateSecretReference,
  validateSettingValue,
  type BranchSettingKey,
  type PlatformModule,
  type TenantSettingKey,
} from '@isp/config';
import { writeAudit } from '@isp/audit';
import type { Prisma } from '@isp/database';
import { Errors } from '../common/errors';
import type { AuthContext } from '../common/auth-context';
import { parseWith } from '../common/zod';
import { DatabaseService } from '../database/database.module';

const updateSettingSchema = z.object({ value: z.unknown() });

@Injectable()
export class SettingsService {
  constructor(private readonly db: DatabaseService) {}

  async list(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.setting.findMany({ where: { tenantId: auth.tenantId! } });
      const stored = new Map(rows.map((r) => [r.key, r.value]));
      const data = TENANT_SETTING_KEYS.map((key) => ({
        key,
        value: stored.has(key) ? stored.get(key) : TENANT_SETTING_DEFAULTS[key],
        isDefault: !stored.has(key),
        updatedAt: rows.find((r) => r.key === key)?.updatedAt.toISOString() ?? null,
      }));
      return { data };
    });
  }

  async entitlements(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const keys = PLATFORM_MODULES.map((m) => entitlementSettingKey(m));
      const rows = await tx.setting.findMany({ where: { tenantId: auth.tenantId!, key: { in: keys } } });
      const stored = new Map(rows.map((r) => [r.key, r.value]));
      return { data: resolveTenantEntitlements(stored) };
    });
  }

  async updateEntitlement(auth: AuthContext, moduleName: string, rawBody: unknown) {
    if (!PLATFORM_MODULES.includes(moduleName as PlatformModule)) {
      throw Errors.notFound('UNKNOWN_MODULE', `Unknown module: ${moduleName}`);
    }
    const body = parseWith(updateSettingSchema, rawBody);
    if (typeof body.value !== 'boolean') {
      throw Errors.validation('Module entitlement must be true or false.', { value: 'Expected boolean' });
    }
    const enabled = body.value;
    const storageKey = entitlementSettingKey(moduleName as PlatformModule);
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const existing = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: storageKey } },
      });
      const saved = await tx.setting.upsert({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: storageKey } },
        create: {
          tenantId: auth.tenantId!,
          key: storageKey,
          value: enabled,
          updatedByUserId: auth.userId,
        },
        update: { value: enabled, updatedByUserId: auth.userId },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'entitlement.updated',
        resourceType: 'entitlement',
        resourceId: `${auth.tenantId}:${moduleName}`,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { module: moduleName, before: existing?.value ?? null, after: body.value },
      });
      return { data: { module: moduleName, enabled: saved.value === true, updatedAt: saved.updatedAt.toISOString() } };
    });
  }

  async listBranch(auth: AuthContext, branchId: string) {
    if (auth.branchId && auth.branchId !== branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view settings for your own branch.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const branch = await tx.branch.findFirst({ where: { id: branchId, tenantId: auth.tenantId! } });
      if (!branch) throw Errors.notFound('BRANCH_NOT_FOUND', 'Branch not found.');

      const prefix = `branch.${branchId}.`;
      const rows = await tx.setting.findMany({
        where: { tenantId: auth.tenantId!, key: { startsWith: prefix } },
      });
      const stored = new Map(rows.map((r) => [r.key.slice(prefix.length), r.value]));
      const data = BRANCH_SETTING_KEYS.map((key) => ({
        key,
        branchId,
        value: stored.has(key) ? stored.get(key) : BRANCH_SETTING_DEFAULTS[key],
        isDefault: !stored.has(key),
        updatedAt: rows.find((r) => r.key === `${prefix}${key}`)?.updatedAt.toISOString() ?? null,
      }));
      return { data };
    });
  }

  async updateBranch(auth: AuthContext, branchId: string, key: string, rawValue: unknown) {
    if (auth.branchId && auth.branchId !== branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only update settings for your own branch.');
    }
    if (!isBranchSettingKey(key)) {
      throw Errors.notFound('UNKNOWN_SETTING', 'That branch setting does not exist.');
    }
    const settingKey: BranchSettingKey = key;
    const body = parseWith(updateSettingSchema, rawValue);
    const validation = validateBranchSettingValue(settingKey, body.value);
    if (!validation.ok) {
      throw Errors.validation(`Invalid value for ${key}.`, { value: validation.message });
    }
    const nextValue = validation.value;
    const storageKey = `branch.${branchId}.${settingKey}`;

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const branch = await tx.branch.findFirst({ where: { id: branchId, tenantId: auth.tenantId! } });
      if (!branch) throw Errors.notFound('BRANCH_NOT_FOUND', 'Branch not found.');

      const existing = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: storageKey } },
      });
      const before = existing ? existing.value : BRANCH_SETTING_DEFAULTS[settingKey];
      const saved = await tx.setting.upsert({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: storageKey } },
        create: {
          tenantId: auth.tenantId!,
          key: storageKey,
          value: nextValue as Prisma.InputJsonValue,
          updatedByUserId: auth.userId,
        },
        update: { value: nextValue as Prisma.InputJsonValue, updatedByUserId: auth.userId },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'settings.branch_updated',
        resourceType: 'branch_setting',
        resourceId: `${branchId}:${settingKey}`,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { branchId, key: settingKey, before, after: nextValue },
      });
      return {
        data: { branchId, key: settingKey, value: saved.value, updatedAt: saved.updatedAt.toISOString() },
      };
    });
  }

  async update(auth: AuthContext, key: string, rawValue: unknown) {
    if (isSecretSettingKey(key)) {
      const body = parseWith(updateSettingSchema, rawValue);
      const refCheck = validateSecretReference(body.value);
      if (!refCheck.ok) {
        throw Errors.badRequest('SECRET_VALUE_FORBIDDEN', refCheck.message);
      }
      // Secret references are stored strictly under secret_ref.<key> and only return the reference string.
      const storageKey = key.startsWith('secret_ref.') ? key : `secret_ref.${key}`;
      return this.db.withTenant(auth.tenantId!, async (tx) => {
        const existing = await tx.setting.findUnique({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: storageKey } },
        });
        const saved = await tx.setting.upsert({
          where: { tenantId_key: { tenantId: auth.tenantId!, key: storageKey } },
          create: {
            tenantId: auth.tenantId!,
            key: storageKey,
            value: refCheck.value as Prisma.InputJsonValue,
            updatedByUserId: auth.userId,
          },
          update: { value: refCheck.value as Prisma.InputJsonValue, updatedByUserId: auth.userId },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'settings.secret_ref_updated',
          resourceType: 'setting',
          resourceId: `${auth.tenantId}:${storageKey}`,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: {
            key: storageKey,
            before: existing?.value ?? null,
            after: refCheck.value,
            referenceScheme: String(refCheck.value).split(':')[0],
          },
        });
        return {
          data: { key: storageKey, value: saved.value, isSecretRef: true, updatedAt: saved.updatedAt.toISOString() },
        };
      });
    }

    if (!isTenantSettingKey(key)) {
      throw Errors.notFound('UNKNOWN_SETTING', 'That setting does not exist.');
    }
    const settingKey: TenantSettingKey = key;
    const body = parseWith(updateSettingSchema, rawValue);
    const validation = validateSettingValue(settingKey, body.value);
    if (!validation.ok) {
      throw Errors.validation(`Invalid value for ${key}.`, { value: validation.message });
    }
    const nextValue = validation.value;

    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const existing = await tx.setting.findUnique({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: settingKey } },
      });
      const before = existing ? existing.value : TENANT_SETTING_DEFAULTS[settingKey];
      const saved = await tx.setting.upsert({
        where: { tenantId_key: { tenantId: auth.tenantId!, key: settingKey } },
        create: {
          tenantId: auth.tenantId!,
          key: settingKey,
          value: nextValue as Prisma.InputJsonValue,
          updatedByUserId: auth.userId,
        },
        update: { value: nextValue as Prisma.InputJsonValue, updatedByUserId: auth.userId },
      });

      let syncedWallets = 0;
      let skippedWallets = 0;
      if (settingKey === 'tenant.currency' && typeof nextValue === 'string') {
        const newCurrency = nextValue.toUpperCase();
        const wallets = await tx.partnerWallet.findMany({
          where: { tenantId: auth.tenantId!, currency: { not: newCurrency } },
          select: {
            id: true,
            availableBalanceMinor: true,
            pendingBalanceMinor: true,
            heldBalanceMinor: true,
            iouBalanceMinor: true,
          },
        });
        const zeroBalanceIds = wallets
          .filter(
            (w) =>
              w.availableBalanceMinor === 0n &&
              w.pendingBalanceMinor === 0n &&
              w.heldBalanceMinor === 0n &&
              w.iouBalanceMinor === 0n,
          )
          .map((w) => w.id);
        skippedWallets = wallets.length - zeroBalanceIds.length;
        if (zeroBalanceIds.length > 0) {
          const updated = await tx.partnerWallet.updateMany({
            where: { tenantId: auth.tenantId!, id: { in: zeroBalanceIds } },
            data: { currency: newCurrency },
          });
          syncedWallets = updated.count;
        }
      }

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        actorType: auth.isPlatformOwner ? 'PLATFORM_OWNER' : 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'settings.updated',
        resourceType: 'setting',
        resourceId: `${auth.tenantId}:${settingKey}`,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: {
          key: settingKey,
          before,
          after: nextValue,
          ...(settingKey === 'tenant.currency' ? { syncedWallets, skippedWallets } : {}),
        },
      });
      return {
        data: {
          key: saved.key,
          value: saved.value,
          updatedAt: saved.updatedAt.toISOString(),
          ...(settingKey === 'tenant.currency' ? { syncedWallets, skippedWallets } : {}),
        },
      };
    });
  }
}
