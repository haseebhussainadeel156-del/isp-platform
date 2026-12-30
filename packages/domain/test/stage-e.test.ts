import { describe, expect, it } from 'vitest';
import {
  BelowCostPriceError,
  EXACT_MINOR_UNIT_POLICY,
  RADIUS_DICTIONARY,
  addDuration,
  buildAreaTree,
  calculatePricingPreview,
  compileRadiusPolicyPreview,
  computeRenewalExpiryWithCarryover,
  evaluateFormula,
  evaluateTransitionDebounce,
  isValidTimeOfDay,
  reconcileOfflineTransition,
  resolveAllocationAt,
  resolveEffectivePrice,
  validateAllocationRule,
  validateFormula,
  validateTaxFeeRules,
  wouldCreateAreaCycle,
  type AllocationRule,
  type CurrencyRoundingPolicy,
  type RadiusPolicySpec,
} from '../src';

describe('E1 — area tree cycle prevention & projection', () => {
  it('detects self-parenting and deep descendant cycles', () => {
    const parents = new Map<string, string | null>([
      ['region', null],
      ['city', 'region'],
      ['zone', 'city'],
      ['street', 'zone'],
    ]);
    expect(wouldCreateAreaCycle(parents, 'region', null)).toBe(false);
    expect(wouldCreateAreaCycle(parents, 'region', 'region')).toBe(true);
    expect(wouldCreateAreaCycle(parents, 'region', 'street')).toBe(true);
    expect(wouldCreateAreaCycle(parents, 'city', 'zone')).toBe(true);
    expect(wouldCreateAreaCycle(parents, 'street', 'region')).toBe(false);
  });

  it('builds a deterministically sorted area forest', () => {
    const tree = buildAreaTree([
      { id: 'c2', parentId: 'r1', name: 'Zone B', code: 'ZB', areaType: 'ZONE', sortOrder: 2, status: 'ACTIVE' },
      { id: 'c1', parentId: 'r1', name: 'Zone A', code: 'ZA', areaType: 'ZONE', sortOrder: 1, status: 'ACTIVE' },
      { id: 'r1', parentId: null, name: 'North', code: 'N', areaType: 'REGION', sortOrder: 0, status: 'ACTIVE' },
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0].code).toBe('N');
    expect(tree[0].children.map((c) => c.code)).toEqual(['ZA', 'ZB']);
  });
});

describe('E2 — allow-listed tax/fee formula evaluator (§11.4)', () => {
  it('evaluates valid arithmetic and allow-listed functions', () => {
    expect(evaluateFormula('subtotal * 0.15', { subtotal: 2000 })).toBeCloseTo(300);
    expect(evaluateFormula('round(max(100, (subtotal - discount) * 0.175))', { subtotal: 1000, discount: 100 })).toBe(
      158,
    );
    expect(evaluateFormula('min(500, fee + base) - abs(-25)', { fee: 100, base: 200 })).toBe(275);
  });

  it('rejects arbitrary JS, unknown functions, unknown variables, and invalid syntax', () => {
    expect(validateFormula('process.exit(1)').ok).toBe(false);
    expect(validateFormula('constructor.constructor("return 1")()').ok).toBe(false);
    expect(validateFormula('eval("1+1")').ok).toBe(false);
    expect(validateFormula('sqrt(4)').ok).toBe(false);
    expect(validateFormula('secret_var + 10').ok).toBe(false);
    expect(validateFormula('subtotal * (1 + 2').ok).toBe(false);
    expect(validateFormula('1; 2').ok).toBe(false);
    expect(validateFormula('').ok).toBe(false);
  });

  it('rejects division by zero at runtime', () => {
    expect(() => evaluateFormula('subtotal / quantity', { subtotal: 100, quantity: 0 })).toThrow(/Division by zero/);
  });

  it('validates structured tax/fee rule arrays', () => {
    expect(
      validateTaxFeeRules([
        { id: '1', name: 'GST', kind: 'TAX', mode: 'PERCENT', rateBps: 1700, taxable: true, order: 1 },
        { id: '2', name: 'Env Fee', kind: 'FEE', mode: 'FLAT', amountMinor: 50, taxable: false, order: 2 },
        { id: '3', name: 'Custom', kind: 'FEE', mode: 'FORMULA', formula: 'min(200, subtotal * 0.05)', order: 3 },
      ]).ok,
    ).toBe(true);

    expect(
      validateTaxFeeRules([{ id: 'bad', name: 'Bad', kind: 'TAX', mode: 'FORMULA', formula: 'alert(1)', order: 1 }]).ok,
    ).toBe(false);
  });
});

describe('E3 — vendor-neutral RADIUS policy compiler stub (§16.3)', () => {
  const fullSpec: RadiusPolicySpec = {
    downloadKbps: 50000,
    uploadKbps: 25000,
    burstDownloadKbps: 75000,
    burstUploadKbps: 35000,
    burstThresholdDownloadKbps: 40000,
    burstThresholdUploadKbps: 20000,
    burstTimeSeconds: 10,
    priority: 5,
    addressList: 'GOLD_USERS',
    ipv4Pool: 'pool-v4-main',
    ipv6PrefixPool: 'pool-v6-main',
    delegatedIpv6PrefixPool: 'pd-v6-main',
    vlanId: 120,
    dnsServers: ['1.1.1.1', '8.8.8.8'],
    sessionTimeoutSeconds: 86400,
    idleTimeoutSeconds: 600,
    simultaneousSessions: 2,
    quotaProfile: 'quota-200gb',
    expiredFallbackProfile: 'expired-walled-garden',
    disabledFallbackProfile: 'disabled-redirect',
  };

  it('emits MikroTik stub attributes, RFC attributes, and deterministic checksum', () => {
    const p1 = compileRadiusPolicyPreview(fullSpec, 'MIKROTIK_STUB');
    const p2 = compileRadiusPolicyPreview({ ...fullSpec }, 'MIKROTIK_STUB');
    expect(p1.specChecksum).toBe(p2.specChecksum);
    expect(p1.wouldSend.some((a) => a.attribute === 'Mikrotik-Rate-Limit' && a.value === '25M/50M 35M/75M 20M/40M 10/10 5')).toBe(true);
    expect(p1.wouldSend.some((a) => a.attribute === 'Framed-Pool' && a.value === 'pool-v4-main')).toBe(true);
    expect(p1.wouldSend.some((a) => a.attribute === 'Delegated-IPv6-Prefix-Pool' && a.value === 'pd-v6-main')).toBe(true);
    expect(p1.wouldSend.some((a) => a.attribute === 'Tunnel-Private-Group-Id' && a.value === '120')).toBe(true);
    expect(p1.wouldSend.some((a) => a.attribute === 'Simultaneous-Use' && a.value === '2')).toBe(true);
    expect(p1.warnings.some((w) => w.code === 'UNKNOWN_DICTIONARY_ATTRIBUTE')).toBe(false);
  });

  it('never silently drops unknown dictionary attributes and emits warnings', () => {
    const preview = compileRadiusPolicyPreview(
      {
        downloadKbps: 10000,
        uploadKbps: 10000,
        extraAttributes: [{ attribute: 'Vendor-Custom-Magic', value: 'turbo' }],
      },
      'GENERIC_RFC',
    );
    expect(preview.wouldSend.some((a) => a.attribute === 'Vendor-Custom-Magic' && a.value === 'turbo')).toBe(true);
    expect(preview.warnings.some((w) => w.code === 'UNKNOWN_DICTIONARY_ATTRIBUTE')).toBe(true);
    expect(preview.warnings.some((w) => w.code === 'VENDOR_RATE_ATTR_DEFERRED')).toBe(true);
    expect(preview.warnings.some((w) => w.code === 'MISSING_EXPIRED_FALLBACK')).toBe(true);
    expect(preview.warnings.some((w) => w.code === 'MISSING_DISABLED_FALLBACK')).toBe(true);
  });

  it('preserves Check/Reply type, operator, asymmetric burst time, and dictionary defaults', () => {
    const simEntry = RADIUS_DICTIONARY.find((d) => d.attribute === 'Simultaneous-Use');
    expect(simEntry?.defaultAttrType).toBe('CHECK');
    expect(simEntry?.defaultOp).toBe(':=');

    const preview = compileRadiusPolicyPreview(
      {
        downloadKbps: 4000,
        uploadKbps: 4000,
        burstDownloadKbps: 8000,
        burstUploadKbps: 8000,
        burstThresholdDownloadKbps: 3000,
        burstThresholdUploadKbps: 3000,
        burstTimeUploadSeconds: 30,
        burstTimeDownloadSeconds: 20,
        priority: 8,
        simultaneousSessions: 1,
        extraAttributes: [
          { attribute: 'Mikrotik-Group', value: 'vip', attrType: 'REPLY', op: ':=' },
          { attribute: 'NAS-Port-Type', value: 'Ethernet', attrType: 'CHECK', op: '==' },
        ],
      },
      'MIKROTIK_STUB',
    );
    expect(
      preview.wouldSend.some(
        (a) =>
          a.attribute === 'Mikrotik-Rate-Limit' &&
          a.attrType === 'REPLY' &&
          a.op === ':=' &&
          a.value === '4M/4M 8M/8M 3M/3M 30/20 8',
      ),
    ).toBe(true);
    expect(
      preview.wouldSend.some((a) => a.attribute === 'Simultaneous-Use' && a.attrType === 'CHECK' && a.op === ':='),
    ).toBe(true);
    expect(
      preview.wouldSend.some((a) => a.attribute === 'NAS-Port-Type' && a.attrType === 'CHECK' && a.op === '=='),
    ).toBe(true);
    expect(
      preview.wouldSend.some((a) => a.attribute === 'Mikrotik-Group' && a.attrType === 'REPLY' && a.op === ':='),
    ).toBe(true);

    // Explicit Mikrotik-Rate-Limit / Simultaneous-Use in extraAttributes must NOT emit duplicates
    const dedup = compileRadiusPolicyPreview(
      {
        downloadKbps: 4000,
        uploadKbps: 4000,
        simultaneousSessions: 1,
        extraAttributes: [
          { attribute: 'Mikrotik-Rate-Limit', value: '4M/4M 8M/8M 3M/3M 30/30 8', attrType: 'REPLY', op: ':=' },
          { attribute: 'Simultaneous-Use', value: '1', attrType: 'CHECK', op: ':=' },
        ],
      },
      'MIKROTIK_STUB',
    );
    expect(dedup.wouldSend.filter((a) => a.attribute === 'Mikrotik-Rate-Limit')).toHaveLength(1);
    expect(dedup.wouldSend.filter((a) => a.attribute === 'Simultaneous-Use')).toHaveLength(1);
  });
});

describe('Zalpro duration, fixed expiry time, and remaining-days carryover rules', () => {
  it('validates HH:MM:SS cutoff time and adds durations across units', () => {
    expect(isValidTimeOfDay('12:00:00')).toBe(true);
    expect(isValidTimeOfDay('23:59:59')).toBe(true);
    expect(isValidTimeOfDay('24:00:00')).toBe(false);
    expect(isValidTimeOfDay('12:00')).toBe(false);

    const start = new Date('2026-01-31T10:00:00.000Z');
    expect(addDuration(start, 6, 'HOUR').toISOString()).toBe('2026-01-31T16:00:00.000Z');
    expect(addDuration(start, 2, 'WEEK').toISOString()).toBe('2026-02-14T10:00:00.000Z');
    expect(addDuration(start, 1, 'MONTH').toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addDuration(start, 1, 'YEAR').toISOString()).toBe('2027-01-31T10:00:00.000Z');
  });

  it('adds remaining days only when flag is ON and renewing the same package', () => {
    const renewAt = new Date('2026-05-10T08:00:00.000Z');
    const prevEnd = new Date('2026-05-15T14:00:00.000Z'); // 5 days 6 hours remaining

    const samePkgDaily = computeRenewalExpiryWithCarryover({
      renewAt,
      durationValue: 1,
      durationUnit: 'MONTH',
      addRemainingDays: true,
      lastActivatedPackageId: 'pkg-5m',
      renewingPackageId: 'pkg-5m',
      previousPeriodEnd: prevEnd,
      fixedExpiryTime: '12:00:00',
      accountingMode: 'DAILY',
    });
    expect(samePkgDaily.carryoverApplied).toBe(true);
    expect(samePkgDaily.carriedOverDays).toBe(5);
    expect(samePkgDaily.finalExpiry.toISOString()).toBe('2026-06-15T12:00:00.000Z');

    const samePkgHourly = computeRenewalExpiryWithCarryover({
      renewAt,
      durationValue: 1,
      durationUnit: 'MONTH',
      addRemainingDays: true,
      lastActivatedPackageId: 'pkg-5m',
      renewingPackageId: 'pkg-5m',
      previousPeriodEnd: prevEnd,
      accountingMode: 'HOURLY',
    });
    expect(samePkgHourly.carriedOverMs).toBe((5 * 24 + 6) * 3_600_000);

    const diffPkg = computeRenewalExpiryWithCarryover({
      renewAt,
      durationValue: 1,
      durationUnit: 'MONTH',
      addRemainingDays: true,
      lastActivatedPackageId: 'pkg-4m',
      renewingPackageId: 'pkg-5m',
      previousPeriodEnd: prevEnd,
    });
    expect(diffPkg.carryoverApplied).toBe(false);
    expect(diffPkg.carriedOverDays).toBe(0);
    expect(diffPkg.finalExpiry.toISOString()).toBe('2026-06-10T08:00:00.000Z');

    const disabledFlag = computeRenewalExpiryWithCarryover({
      renewAt,
      durationValue: 1,
      durationUnit: 'MONTH',
      addRemainingDays: false,
      lastActivatedPackageId: 'pkg-5m',
      renewingPackageId: 'pkg-5m',
      previousPeriodEnd: prevEnd,
    });
    expect(disabledFlag.carryoverApplied).toBe(false);
    expect(disabledFlag.carriedOverDays).toBe(0);
  });
});

describe('E4 — dynamic time/day bandwidth allocation engine (§11.3)', () => {
  const baseRate = { downloadKbps: 20000, uploadKbps: 10000 };
  const rules: AllocationRule[] = [
    {
      id: 'rule-night-boost',
      name: 'Night Boost',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startMinute: 0,
      endMinute: 360, // 00:00..06:00
      priority: 10,
      enabled: true,
      rate: { downloadKbps: 50000, uploadKbps: 25000 },
    },
    {
      id: 'rule-peak-throttle',
      name: 'Weekday Peak',
      daysOfWeek: [1, 2, 3, 4, 5],
      startMinute: 1080, // 18:00
      endMinute: 1380, // 23:00
      priority: 20,
      enabled: true,
      rate: { downloadKbps: 10000, uploadKbps: 5000 },
    },
    {
      id: 'rule-vip-evening',
      name: 'VIP Evening Override',
      daysOfWeek: [1, 2, 3, 4, 5],
      startMinute: 1140, // 19:00
      endMinute: 1260, // 21:00
      priority: 30,
      enabled: true,
      rate: { downloadKbps: 40000, uploadKbps: 20000 },
    },
  ];

  const cases: Array<{ name: string; instant: string; tz: string; expectedSource: string; expectedDown: number; expectedRule: string | null }> = [
    {
      name: 'night boost in Asia/Karachi (02:00 PKT = 21:00Z prior day)',
      instant: '2026-05-04T21:00:00.000Z',
      tz: 'Asia/Karachi',
      expectedSource: 'RULE',
      expectedDown: 50000,
      expectedRule: 'rule-night-boost',
    },
    {
      name: 'no-match daytime falls back to base rate',
      instant: '2026-05-05T07:00:00.000Z', // 12:00 PKT Tue
      tz: 'Asia/Karachi',
      expectedSource: 'BASE_FALLBACK',
      expectedDown: 20000,
      expectedRule: null,
    },
    {
      name: 'overlap resolves to highest priority (VIP wins over peak at 19:30 PKT)',
      instant: '2026-05-05T14:30:00.000Z', // 19:30 PKT Tue
      tz: 'Asia/Karachi',
      expectedSource: 'RULE',
      expectedDown: 40000,
      expectedRule: 'rule-vip-evening',
    },
    {
      name: 'peak rule resumes at 21:00 PKT (end boundary exclusive)',
      instant: '2026-05-05T16:00:00.000Z', // 21:00 PKT Tue
      tz: 'Asia/Karachi',
      expectedSource: 'RULE',
      expectedDown: 10000,
      expectedRule: 'rule-peak-throttle',
    },
    {
      name: 'DST spring-forward in America/New_York (2026-03-08 01:30 EST -> 03:30 EDT)',
      instant: '2026-03-08T07:30:00.000Z', // 03:30 EDT (Sun) — inside Night Boost
      tz: 'America/New_York',
      expectedSource: 'RULE',
      expectedDown: 50000,
      expectedRule: 'rule-night-boost',
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const res = resolveAllocationAt(new Date(c.instant), c.tz, baseRate, rules);
      expect(res.source).toBe(c.expectedSource);
      expect(res.effectiveRate.downloadKbps).toBe(c.expectedDown);
      expect(res.matchedRuleId).toBe(c.expectedRule);
    });
  }

  it('supports MOST_SPECIFIC overlap strategy and custom fallback', () => {
    const res = resolveAllocationAt(new Date('2026-05-05T14:30:00.000Z'), 'Asia/Karachi', baseRate, [
      { ...rules[1], priority: 50 }, // 300-min window, higher priority
      { ...rules[2], priority: 10 }, // 120-min window, lower priority but more specific
    ], { overlapStrategy: 'MOST_SPECIFIC' });
    expect(res.matchedRuleId).toBe('rule-vip-evening');

    const fallbackRes = resolveAllocationAt(
      new Date('2026-05-05T07:00:00.000Z'),
      'Asia/Karachi',
      baseRate,
      rules,
      { fallbackRate: { downloadKbps: 5000, uploadKbps: 2500 } },
    );
    expect(fallbackRes.source).toBe('CUSTOM_FALLBACK');
    expect(fallbackRes.effectiveRate.downloadKbps).toBe(5000);
  });

  it('detects DST transition nearby', () => {
    // 2026-03-08 06:30 UTC is right around New York spring-forward (07:00 UTC)
    const res = resolveAllocationAt(new Date('2026-03-08T06:30:00.000Z'), 'America/New_York', baseRate, rules);
    expect(res.dstActiveChangedNearby).toBe(true);
  });

  it('debounces rapid transitions and reconciles offline subscribers to current state', () => {
    const t0 = new Date('2026-05-05T14:00:00.000Z');
    const t1 = new Date('2026-05-05T14:02:00.000Z'); // 120s later
    const t2 = new Date('2026-05-05T14:10:00.000Z'); // 600s later

    expect(evaluateTransitionDebounce(t0, 'a', t1, 'b', 300)).toEqual({
      apply: false,
      reason: 'DEBOUNCED',
      remainingDebounceSeconds: 180,
    });
    expect(evaluateTransitionDebounce(t0, 'a', t2, 'b', 300).apply).toBe(true);

    // Subscriber offline since night boost (02:00 PKT), wakes up at 19:30 PKT -> jumps straight to VIP evening
    const rec = reconcileOfflineTransition(
      'rule-night-boost',
      new Date('2026-05-04T21:00:00.000Z'),
      new Date('2026-05-05T14:30:00.000Z'),
      'Asia/Karachi',
      baseRate,
      rules,
      { minDebounceSeconds: 300 },
    );
    expect(rec.resolution.matchedRuleId).toBe('rule-vip-evening');
    expect(rec.debounce.apply).toBe(true);
  });

  it('rejects invalid allocation rules', () => {
    expect(validateAllocationRule({ ...rules[0], startMinute: 600, endMinute: 300 }).ok).toBe(false);
    expect(validateAllocationRule({ ...rules[0], daysOfWeek: [7] }).ok).toBe(false);
  });
});

describe('E5 — three-layer pricing resolution & floor validation (C-18 / C-19)', () => {
  it('resolves customer -> reseller retail -> package standard in strict order', () => {
    expect(
      resolveEffectivePrice({
        packageStandardRetailMinor: 4000n,
      }).source,
    ).toBe('PACKAGE_STANDARD');

    expect(
      resolveEffectivePrice({
        packageStandardRetailMinor: 4000n,
        resellerWholesaleMinor: 2500n,
        resellerAssignedRetailMinor: 3500n,
      }),
    ).toMatchObject({ retailMinor: 3500n, source: 'RESELLER_RETAIL', floorMinor: 2500n, belowCost: false });

    expect(
      resolveEffectivePrice({
        packageStandardRetailMinor: 4000n,
        resellerWholesaleMinor: 2500n,
        resellerAssignedRetailMinor: 3500n,
        customerAgreedRetailMinor: 3200n,
      }),
    ).toMatchObject({ retailMinor: 3200n, source: 'CUSTOMER_AGREED', floorMinor: 2500n, belowCost: false });
  });

  it('blocks below-cost pricing without admin override and reason', () => {
    expect(() =>
      resolveEffectivePrice({
        packageStandardRetailMinor: 4000n,
        resellerWholesaleMinor: 2800n,
        customerAgreedRetailMinor: 2500n,
      }),
    ).toThrow(BelowCostPriceError);

    expect(() =>
      resolveEffectivePrice({
        packageStandardRetailMinor: 4000n,
        resellerWholesaleMinor: 2800n,
        customerAgreedRetailMinor: 2500n,
        isAdminOverride: true,
        overrideReason: '   ',
      }),
    ).toThrow(BelowCostPriceError);

    const overridden = resolveEffectivePrice({
      packageStandardRetailMinor: 4000n,
      resellerWholesaleMinor: 2800n,
      customerAgreedRetailMinor: 2500n,
      isAdminOverride: true,
      overrideReason: 'Strategic retention offer approved by MD',
    });
    expect(overridden.overrideApplied).toBe(true);
    expect(overridden.belowCost).toBe(true);
    expect(overridden.retailMinor).toBe(2500n);
  });

  it('golden 13-day USD (exact cents) and PKR (step-10 suggestion)', () => {
    const usd = calculatePricingPreview(
      {
        packageStandardRetailMinor: 4000n,
        resellerWholesaleMinor: 2800n,
        resellerAssignedRetailMinor: 3800n,
      },
      13,
      EXACT_MINOR_UNIT_POLICY('USD', 2),
    );
    // 3800 * 13 / 30 = 1646.66 -> 1647 cents; 2800 * 13 / 30 = 1213.33 -> 1213 cents
    expect(usd.proration.suggestedCustomerMinor).toBe(1647n);
    expect(usd.proration.walletDeductionMinor).toBe(1213n);
    expect(usd.resolved.source).toBe('RESELLER_RETAIL');

    const pkrPolicy: CurrencyRoundingPolicy = {
      currency: 'PKR',
      decimals: 0,
      enforceStep: true,
      priceStepMinor: 10n,
    };
    const pkr = calculatePricingPreview(
      {
        packageStandardRetailMinor: 3000n,
        resellerWholesaleMinor: 1800n,
        customerAgreedRetailMinor: 2500n,
      },
      13,
      pkrPolicy,
    );
    // 2500 * 13 / 30 = 1083.33 -> 1083 exact -> 1080 suggested; wholesale = 780 exact
    expect(pkr.proration.exactRetailMinor).toBe(1083n);
    expect(pkr.proration.suggestedCustomerMinor).toBe(1080n);
    expect(pkr.proration.walletDeductionMinor).toBe(780n);
    expect(pkr.resolved.source).toBe('CUSTOMER_AGREED');
  });
});
