import { describe, expect, it } from 'vitest';
import {
  BRANCH_SETTING_DEFAULTS,
  TENANT_SETTING_DEFAULTS,
  resolveTenantEntitlements,
  validateScopedSettingValue,
  validateSecretReference,
  validateSettingValue,
} from '../src';

describe('settings schemas (tenant & branch scoped)', () => {
  it('accepts valid tenant settings including C-18 billing rounding config', () => {
    expect(validateSettingValue('tenant.timezone', 'Asia/Karachi')).toEqual({ ok: true, value: 'Asia/Karachi' });
    expect(validateSettingValue('tenant.currency', 'PKR')).toEqual({ ok: true, value: 'PKR' });
    expect(validateSettingValue('billing.currency_decimals', 0)).toEqual({ ok: true, value: 0 });
    expect(validateSettingValue('billing.enforce_price_step', true)).toEqual({ ok: true, value: true });
    expect(validateSettingValue('billing.price_step', 10)).toEqual({ ok: true, value: 10 });
  });

  it('rejects invalid tenant setting values', () => {
    expect(validateSettingValue('tenant.timezone', 'Not/A_Zone').ok).toBe(false);
    expect(validateSettingValue('tenant.currency', 'usd').ok).toBe(false);
    expect(validateSettingValue('billing.price_step', 0).ok).toBe(false);
    expect(validateSettingValue('billing.currency_decimals', 6).ok).toBe(false);
  });

  it('validates scoped settings and rejects cross-scope keys', () => {
    expect(validateScopedSettingValue('branch', 'branch.timezone', 'UTC')).toEqual({ ok: true, value: 'UTC' });
    expect(validateScopedSettingValue('branch', 'tenant.currency', 'USD').ok).toBe(false);
    expect(validateScopedSettingValue('tenant', 'branch.timezone', 'UTC').ok).toBe(false);
  });

  it('allows only secret references (env:/vault:/kms:), never raw values', () => {
    expect(validateSecretReference('env:SMTP_PASSWORD')).toEqual({ ok: true, value: 'env:SMTP_PASSWORD' });
    expect(validateSecretReference('vault:tenant-a/radius_secret').ok).toBe(true);
    expect(validateSecretReference('kms:key/123').ok).toBe(true);
    expect(validateSecretReference('my-plaintext-password').ok).toBe(false);
  });

  it('resolves tenant feature entitlements with safe defaults', () => {
    const stored = new Map<string, unknown>([
      ['entitlement.ftth', true],
      ['entitlement.billing', false],
    ]);
    const ent = resolveTenantEntitlements(stored);
    expect(ent.crm).toBe(true);
    expect(ent.ftth).toBe(true);
    expect(ent.billing).toBe(false);
    expect(ent.api).toBe(false);
  });

  it('exposes typed defaults for tenant and branch scopes', () => {
    expect(TENANT_SETTING_DEFAULTS['tenant.currency']).toBe('USD');
    expect(TENANT_SETTING_DEFAULTS['billing.enforce_price_step']).toBe(false);
    expect(BRANCH_SETTING_DEFAULTS['branch.require_mfa']).toBe(false);
  });
});
