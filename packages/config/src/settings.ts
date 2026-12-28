import { z } from 'zod';
import { isValidTimeZone } from '@isp/domain';

/**
 * Tenant- and branch-configurable settings. Each key has a typed validator so bad values
 * are rejected at the API boundary and can never reach the database.
 * Phase 1 ships only generic, jurisdiction-neutral settings (C-07).
 */
export type SettingScope = 'tenant' | 'branch';

export const TENANT_SETTING_SCHEMAS = {
  'tenant.timezone': z.string().refine(isValidTimeZone, 'Must be a valid IANA timezone, e.g. Asia/Karachi'),
  'tenant.currency': z.string().regex(/^[A-Z]{3}$/, 'Must be a 3-letter uppercase ISO currency code, e.g. USD'),
  'tenant.locale': z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Must be a language tag, e.g. en or en-US'),
  'org.require_mfa': z.boolean(),
  'billing.currency_decimals': z.number().int().min(0).max(4),
  'billing.enforce_price_step': z.boolean(),
  'billing.price_step': z.number().int().min(1).max(10000),
  'partner.rate_grandfathering_policy': z.enum(['GRANDFATHER_UNTIL_MIGRATION', 'NEXT_RENEWAL']),
} as const;

export type TenantSettingKey = keyof typeof TENANT_SETTING_SCHEMAS;

export const TENANT_SETTING_DEFAULTS: { [K in TenantSettingKey]: z.infer<(typeof TENANT_SETTING_SCHEMAS)[K]> } = {
  'tenant.timezone': 'UTC',
  'tenant.currency': 'USD',
  'tenant.locale': 'en',
  'org.require_mfa': false,
  'billing.currency_decimals': 2,
  'billing.enforce_price_step': false,
  'billing.price_step': 1,
  'partner.rate_grandfathering_policy': 'GRANDFATHER_UNTIL_MIGRATION',
};

export const BRANCH_SETTING_SCHEMAS = {
  'branch.timezone': z.string().refine(isValidTimeZone, 'Must be a valid IANA timezone, e.g. Asia/Karachi'),
  'branch.locale': z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Must be a language tag, e.g. en or en-US'),
  'branch.require_mfa': z.boolean(),
} as const;

export type BranchSettingKey = keyof typeof BRANCH_SETTING_SCHEMAS;

export const BRANCH_SETTING_DEFAULTS: { [K in BranchSettingKey]: z.infer<(typeof BRANCH_SETTING_SCHEMAS)[K]> } = {
  'branch.timezone': 'UTC',
  'branch.locale': 'en',
  'branch.require_mfa': false,
};

/** Secret settings may store external references ONLY — never plaintext secret values. */
export const SECRET_REF_REGEX = /^(env|vault|kms):[A-Za-z0-9_./-]+$/;
const SECRET_SETTING_KEY_PATTERN = /(secret|password|token|api[-_]?key|private[-_]?key)/i;

export function isSecretSettingKey(key: string): boolean {
  return SECRET_SETTING_KEY_PATTERN.test(key);
}

export function validateSecretReference(value: unknown): SettingValidation {
  if (typeof value !== 'string' || !SECRET_REF_REGEX.test(value)) {
    return {
      ok: false,
      message: 'Secret values cannot be stored in settings. Use a reference such as env:VAR_NAME or vault:path/key.',
    };
  }
  return { ok: true, value };
}

/**
 * Feature-entitlement stub (module on/off per tenant). Automated vendor billing
 * is deferred (C-03); this keeps module gating ready without coupling to billing.
 */
export const PLATFORM_MODULES = ['crm', 'billing', 'radius', 'partners', 'ftth', 'api'] as const;
export type PlatformModule = (typeof PLATFORM_MODULES)[number];

export const TENANT_ENTITLEMENT_DEFAULTS: Record<PlatformModule, boolean> = {
  crm: true,
  billing: true,
  radius: true,
  partners: true,
  ftth: false,
  api: false,
};

export function entitlementSettingKey(module: PlatformModule): string {
  return `entitlement.${module}`;
}

export function resolveTenantEntitlements(stored: ReadonlyMap<string, unknown>): Record<PlatformModule, boolean> {
  const result = {} as Record<PlatformModule, boolean>;
  for (const mod of PLATFORM_MODULES) {
    const raw = stored.get(entitlementSettingKey(mod));
    result[mod] = typeof raw === 'boolean' ? raw : TENANT_ENTITLEMENT_DEFAULTS[mod];
  }
  return result;
}

export function isTenantSettingKey(key: string): key is TenantSettingKey {
  return Object.prototype.hasOwnProperty.call(TENANT_SETTING_SCHEMAS, key);
}

export function isBranchSettingKey(key: string): key is BranchSettingKey {
  return Object.prototype.hasOwnProperty.call(BRANCH_SETTING_SCHEMAS, key);
}

export type SettingValidation = { ok: true; value: unknown } | { ok: false; message: string };

export function validateSettingValue(key: TenantSettingKey, value: unknown): SettingValidation {
  const schema = TENANT_SETTING_SCHEMAS[key];
  const result = schema.safeParse(value);
  if (!result.success) {
    return { ok: false, message: result.error.issues[0]?.message ?? 'Invalid value' };
  }
  return { ok: true, value: result.data };
}

export function validateBranchSettingValue(key: BranchSettingKey, value: unknown): SettingValidation {
  const schema = BRANCH_SETTING_SCHEMAS[key];
  const result = schema.safeParse(value);
  if (!result.success) {
    return { ok: false, message: result.error.issues[0]?.message ?? 'Invalid value' };
  }
  return { ok: true, value: result.data };
}

export function validateScopedSettingValue(scope: SettingScope, key: string, value: unknown): SettingValidation {
  if (scope === 'tenant') {
    if (!isTenantSettingKey(key)) return { ok: false, message: `Unknown tenant setting key: ${key}` };
    return validateSettingValue(key, value);
  }
  if (!isBranchSettingKey(key)) return { ok: false, message: `Unknown branch setting key: ${key}` };
  return validateBranchSettingValue(key, value);
}

export const TENANT_SETTING_KEYS = Object.keys(TENANT_SETTING_SCHEMAS) as TenantSettingKey[];
export const BRANCH_SETTING_KEYS = Object.keys(BRANCH_SETTING_SCHEMAS) as BranchSettingKey[];
