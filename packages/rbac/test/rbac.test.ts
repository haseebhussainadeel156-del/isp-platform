import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_CODES,
  ROLE_TEMPLATES,
  TENANT_PERMISSION_CODES,
  computeEffectivePermissions,
  diffPermissions,
  getRoleTemplate,
  intersect,
  isSubset,
  missingFromCeiling,
  resolveTemplatePermissions,
} from '../src';

describe('permission registry and templates', () => {
  it('has unique permission codes', () => {
    expect(new Set(ALL_PERMISSION_CODES).size).toBe(ALL_PERMISSION_CODES.length);
  });

  it('keeps platform permissions out of tenant templates', () => {
    const platform = ALL_PERMISSION_CODES.filter((c) => c.startsWith('platform.'));
    expect(platform.length).toBeGreaterThan(0);
    for (const template of ROLE_TEMPLATES) {
      for (const code of resolveTemplatePermissions(template)) {
        expect(code.startsWith('platform.')).toBe(false);
      }
    }
  });

  it('gives the ISP Owner template every tenant permission', () => {
    const owner = getRoleTemplate('isp_owner');
    expect(owner).toBeDefined();
    expect(resolveTemplatePermissions(owner!).sort()).toEqual([...TENANT_PERMISSION_CODES].sort());
  });

  it('every template loads without unknown permission errors', () => {
    expect(ROLE_TEMPLATES.length).toBe(9);
  });
});

describe('parent-bounded delegation', () => {
  const all = ['a.read', 'a.write', 'b.read', 'b.write'];

  it('root effective = granted', () => {
    const eff = computeEffectivePermissions([{ granted: all }]);
    expect([...eff].sort()).toEqual([...all].sort());
  });

  it('child can never exceed parent', () => {
    const eff = computeEffectivePermissions([
      { granted: ['a.read', 'a.write'] }, // root
      { granted: ['a.read', 'b.read'] }, // child was granted more than root has
    ]);
    expect([...eff]).toEqual(['a.read']);
  });

  it('intersects through every ancestor level (grandchild)', () => {
    const eff = computeEffectivePermissions([
      { granted: ['a.read', 'a.write', 'b.read', 'b.write'] }, // owner
      { granted: ['a.read', 'a.write', 'b.read'] }, // branch manager
      { granted: ['a.read', 'b.read', 'b.write'] }, // cashier granted by manager
    ]);
    expect([...eff].sort()).toEqual(['a.read', 'b.read']);
  });

  it('parent losing a permission removes it from children immediately', () => {
    const childGranted = ['a.read', 'b.read'];
    const before = computeEffectivePermissions([{ granted: ['a.read', 'b.read'] }, { granted: childGranted }]);
    const after = computeEffectivePermissions([{ granted: ['a.read'] }, { granted: childGranted }]);
    expect(before.has('b.read')).toBe(true);
    expect(after.has('b.read')).toBe(false);
  });

  it('parent gaining a permission does not widen a child whose granted set lacks it', () => {
    const childGranted = ['a.read'];
    const eff = computeEffectivePermissions([{ granted: ['a.read', 'b.read'] }, { granted: childGranted }]);
    expect([...eff]).toEqual(['a.read']);
  });

  it('template assignment is clamped to the parent ceiling', () => {
    const templatePerms = resolveTemplatePermissions(getRoleTemplate('finance_manager')!);
    const parentCeiling = ['billing.invoice.read', 'billing.payment.read', 'billing.payment.create'];
    const clamped = [...intersect(templatePerms, parentCeiling)].sort();
    expect(clamped).toEqual(['billing.invoice.read', 'billing.payment.create', 'billing.payment.read']);
  });

  it('detects custom permissions that exceed the ceiling', () => {
    const ceiling = ['a.read', 'b.read'];
    expect(missingFromCeiling(['a.read', 'c.write', 'c.write'], ceiling)).toEqual(['c.write']);
    expect(isSubset(['a.read'], ceiling)).toBe(true);
    expect(isSubset(['a.read', 'c.write'], ceiling)).toBe(false);
  });

  it('reports added and removed permissions for audit', () => {
    expect(diffPermissions(['a.read', 'b.read'], ['b.read', 'c.write'])).toEqual({
      added: ['c.write'],
      removed: ['a.read'],
    });
  });
});
