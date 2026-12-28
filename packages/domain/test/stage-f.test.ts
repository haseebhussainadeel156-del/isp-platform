import { describe, expect, it } from 'vitest';
import {
  InvalidStateTransitionError,
  buildPeriodKey,
  buildRenewalIdempotencyKey,
  normalizeEmail,
  normalizeIdentityNumber,
  normalizePhone,
  normalizeUsername,
  parseCsv,
  serializeCsv,
  transitionAccountState,
  transitionServiceState,
  validateCustomFieldValues,
  type CustomFieldDef,
  type ServiceLifecycleState,
  type ServiceTransitionCommand,
  type SubscriberAccountState,
  type AccountTransitionCommand,
} from '../src';

describe('F1 — subscriber & service state machines (Appendix A)', () => {
  const validAccountCases: Array<[SubscriberAccountState, AccountTransitionCommand, SubscriberAccountState]> = [
    ['PROSPECT', 'ACTIVATE', 'ACTIVE'],
    ['PROSPECT', 'TERMINATE', 'TERMINATED'],
    ['ACTIVE', 'SUSPEND', 'SUSPENDED'],
    ['ACTIVE', 'TERMINATE', 'TERMINATED'],
    ['SUSPENDED', 'RECONNECT', 'ACTIVE'],
    ['SUSPENDED', 'TERMINATE', 'TERMINATED'],
  ];

  const invalidAccountCases: Array<[SubscriberAccountState, AccountTransitionCommand]> = [
    ['PROSPECT', 'SUSPEND'],
    ['PROSPECT', 'RECONNECT'],
    ['ACTIVE', 'ACTIVATE'],
    ['ACTIVE', 'RECONNECT'],
    ['SUSPENDED', 'SUSPEND'],
    ['TERMINATED', 'ACTIVATE'],
    ['TERMINATED', 'RECONNECT'],
    ['TERMINATED', 'TERMINATE'],
  ];

  it.each(validAccountCases)('account %s + %s -> %s', (from, cmd, to) => {
    expect(transitionAccountState(from, cmd)).toBe(to);
  });

  it.each(invalidAccountCases)('rejects invalid account transition %s + %s', (from, cmd) => {
    expect(() => transitionAccountState(from, cmd)).toThrow(InvalidStateTransitionError);
  });

  const validServiceCases: Array<[ServiceLifecycleState, ServiceTransitionCommand, ServiceLifecycleState]> = [
    ['DRAFT', 'REQUEST_PROVISIONING', 'PENDING_PROVISIONING'],
    ['PENDING_PROVISIONING', 'MARK_PROVISIONED', 'ACTIVE'],
    ['PENDING_PROVISIONING', 'MARK_PROVISIONING_FAILED', 'FAILED'],
    ['FAILED', 'REQUEST_PROVISIONING', 'PENDING_PROVISIONING'],
    ['ACTIVE', 'ENTER_GRACE', 'GRACE'],
    ['GRACE', 'EXIT_GRACE', 'ACTIVE'],
    ['ACTIVE', 'SUSPEND', 'SUSPENDED'],
    ['GRACE', 'SUSPEND', 'SUSPENDED'],
    ['SUSPENDED', 'RECONNECT', 'ACTIVE'],
    ['ACTIVE', 'EXPIRE', 'EXPIRED'],
    ['GRACE', 'EXPIRE', 'EXPIRED'],
    ['SUSPENDED', 'EXPIRE', 'EXPIRED'],
    ['EXPIRED', 'RENEW', 'ACTIVE'],
    ['ACTIVE', 'RENEW', 'ACTIVE'],
    ['DRAFT', 'TERMINATE', 'TERMINATED'],
    ['EXPIRED', 'TERMINATE', 'TERMINATED'],
    ['FAILED', 'TERMINATE', 'TERMINATED'],
  ];

  const invalidServiceCases: Array<[ServiceLifecycleState, ServiceTransitionCommand]> = [
    ['DRAFT', 'RECONNECT'],
    ['DRAFT', 'RENEW'],
    ['DRAFT', 'MARK_PROVISIONED'],
    ['PENDING_PROVISIONING', 'SUSPEND'],
    ['EXPIRED', 'SUSPEND'],
    ['EXPIRED', 'RECONNECT'],
    ['FAILED', 'MARK_PROVISIONED'],
    ['TERMINATED', 'RENEW'],
    ['TERMINATED', 'RECONNECT'],
    ['TERMINATED', 'TERMINATE'],
  ];

  it.each(validServiceCases)('service %s + %s -> %s', (from, cmd, to) => {
    expect(transitionServiceState(from, cmd)).toBe(to);
  });

  it.each(invalidServiceCases)('rejects invalid service transition %s + %s', (from, cmd) => {
    expect(() => transitionServiceState(from, cmd)).toThrow(InvalidStateTransitionError);
  });
});

describe('F1/F3/F4 — normalization, custom fields & renewal idempotency keys', () => {
  it('normalizes phone, email, identity, and username consistently', () => {
    expect(normalizePhone('0092 (300) 123-4567')).toBe('+923001234567');
    expect(normalizePhone('  +1 555 222 3333 ')).toBe('+15552223333');
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    expect(normalizeIdentityNumber('42101-1234567-1')).toBe('4210112345671');
    expect(normalizeUsername('  Alice.PPP ')).toBe('alice.ppp');
  });

  it('builds deterministic renewal idempotency keys', () => {
    const key = buildPeriodKey(new Date('2026-12-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'));
    expect(key).toBe('2026-12-01..2027-01-01');
    expect(buildRenewalIdempotencyKey('svc-1', key)).toBe('renew:svc-1:2026-12-01..2027-01-01');
  });

  it('validates typed custom fields strictly', () => {
    const defs: CustomFieldDef[] = [
      { key: 'building', label: 'Building', fieldType: 'TEXT', required: true, validationRegex: '^[A-Z0-9-]+$', enabled: true },
      { key: 'floor', label: 'Floor', fieldType: 'NUMBER', required: false, enabled: true },
      { key: 'vip', label: 'VIP', fieldType: 'BOOLEAN', required: false, enabled: true },
      { key: 'install_pref', label: 'Install Date', fieldType: 'DATE', required: false, enabled: true },
      { key: 'tier', label: 'Tier', fieldType: 'SELECT', required: false, options: ['GOLD', 'SILVER'], enabled: true },
    ];
    expect(
      validateCustomFieldValues(defs, {
        building: 'TWR-A1',
        floor: '5',
        vip: true,
        install_pref: '2026-12-30',
        tier: 'GOLD',
      }),
    ).toEqual({
      ok: true,
      values: { building: 'TWR-A1', floor: 5, vip: true, install_pref: '2026-12-30', tier: 'GOLD' },
    });

    const bad = validateCustomFieldValues(defs, {
      building: 'bad value!',
      floor: 'abc',
      vip: 'yes',
      install_pref: '30-12-2026',
      tier: 'PLATINUM',
      unknown_key: 'x',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(Object.keys(bad.errors).sort()).toEqual(['building', 'floor', 'install_pref', 'tier', 'unknown_key', 'vip']);
    }
  });
});

describe('F6 — RFC-4180 CSV parser & formula-safe serializer', () => {
  it('strips BOM, parses quoted commas/escaped quotes and CRLF', () => {
    const parsed = parseCsv('\uFEFFdisplay_name,phone,notes\r\n"Doe, ""John""",+15551234,"line1"\r\nJane,+15559999,ok\r\n');
    expect(parsed.headers).toEqual(['display_name', 'phone', 'notes']);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].display_name).toBe('Doe, "John"');
    expect(parsed.rows[1].phone).toBe('+15559999');
  });

  it('neutralizes CSV formula injection on export', () => {
    const csv = serializeCsv(['name', 'note'], [{ name: '=CMD|calc', note: 'hello, "world"' }]);
    expect(csv).toContain("'=CMD|calc");
    expect(csv).toContain('"hello, ""world"""');
  });
});
