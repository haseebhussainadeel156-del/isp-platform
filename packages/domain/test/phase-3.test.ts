import { describe, expect, it } from 'vitest';
import {
  UnbalancedJournalError,
  assertBalancedLines,
  buildWholesaleActivationLines,
  calculateTaxBreakdown,
  computeAgingBuckets,
  invertJournalLines,
  type TaxConfig,
} from '../src';

describe('I5 — Tax Engine golden tests (C-20 / WS-TAX-001..006)', () => {
  it('computes compound stacking GST (15%) + PST (5%) accurately to minor units', () => {
    const config: TaxConfig = {
      compound: true,
      components: [
        { id: 'gst', name: 'GST', rateBps: 1500, mode: 'EXCLUSIVE', priority: 1, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
        { id: 'pst', name: 'PST', rateBps: 500, mode: 'EXCLUSIVE', priority: 2, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
      ],
    };
    // Net = 10000 ($100.00); GST = 1500; running = 11500; PST = 5% of 11500 = 575; total = 12075
    const res = calculateTaxBreakdown({ amountMinor: 10000n, config });
    expect(res.netMinor).toBe(10000n);
    expect(res.taxMinor).toBe(2075n);
    expect(res.totalMinor).toBe(12075n);
    expect(res.lines[0].taxMinor).toBe(1500n);
    expect(res.lines[1].taxMinor).toBe(575n);
  });

  it('computes non-compound taxes independently on net subtotal', () => {
    const config: TaxConfig = {
      compound: false,
      components: [
        { id: 'gst', name: 'GST', rateBps: 1500, mode: 'EXCLUSIVE', priority: 1, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
        { id: 'pst', name: 'PST', rateBps: 500, mode: 'EXCLUSIVE', priority: 2, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
      ],
    };
    const res = calculateTaxBreakdown({ amountMinor: 10000n, config });
    expect(res.taxMinor).toBe(2000n);
    expect(res.totalMinor).toBe(12000n);
  });

  it('computes inclusive pricing so net + sum(tax) === total exact', () => {
    const config: TaxConfig = {
      compound: false,
      components: [
        { id: 'vat', name: 'VAT', rateBps: 1500, mode: 'INCLUSIVE', priority: 1, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
        { id: 'levy', name: 'Levy', rateBps: 500, mode: 'INCLUSIVE', priority: 2, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
      ],
    };
    // Total = 12000; net = 12000 / 1.20 = 10000; tax = 2000 (1500 VAT + 500 Levy)
    const res = calculateTaxBreakdown({ amountMinor: 12000n, config });
    expect(res.netMinor).toBe(10000n);
    expect(res.taxMinor).toBe(2000n);
    expect(res.totalMinor).toBe(12000n);
    expect(res.taxMode).toBe('INCLUSIVE');
    expect(res.netMinor + res.lines.reduce((s, l) => s + l.taxMinor, 0n)).toBe(12000n);
  });

  it('returns zero tax for exempt subscribers', () => {
    const config: TaxConfig = {
      compound: false,
      components: [
        { id: 'vat', name: 'VAT', rateBps: 1700, mode: 'EXCLUSIVE', priority: 1, roundingMode: 'HALF_UP', appliesTo: ['RECURRING'] },
      ],
    };
    expect(calculateTaxBreakdown({ amountMinor: 5000n, config, exempt: true })).toMatchObject({
      netMinor: 5000n,
      taxMinor: 0n,
      totalMinor: 5000n,
      taxMode: 'EXEMPT',
    });
  });
});

describe('H3 — Golden journal vectors (Addendum A §4 / WS-T1)', () => {
  it('computes $15/$18/$24/$28 chain netting Wholesale Revenue to exactly $18.00', () => {
    const res = buildWholesaleActivationLines([
      { partnerId: 'franchise-a', wholesaleMinor: 1800n },
      { partnerId: 'dealer-b', wholesaleMinor: 2400n },
      { partnerId: 'sub-dealer-c', wholesaleMinor: 2800n },
    ]);
    expect(res.activatingDebitMinor).toBe(2800n);
    expect(res.netWholesaleRevenueMinor).toBe(1800n);
    expect(res.margins).toEqual([
      { partnerId: 'dealer-b', marginMinor: 400n },
      { partnerId: 'franchise-a', marginMinor: 600n },
    ]);
    // Reversal nets every account to zero
    const rev = invertJournalLines(res.lines);
    assertBalancedLines(rev);
    const byAcc = new Map<string, bigint>();
    for (const l of [...res.lines, ...rev]) {
      byAcc.set(l.accountCode, (byAcc.get(l.accountCode) ?? 0n) + l.debitMinor - l.creditMinor);
    }
    for (const net of byAcc.values()) expect(net).toBe(0n);
  });

  it('rejects unbalanced or two-sided lines', () => {
    expect(() =>
      assertBalancedLines([
        { accountCode: '1000', debitMinor: 100n, creditMinor: 0n },
        { accountCode: '2000', debitMinor: 0n, creditMinor: 99n },
      ]),
    ).toThrow(UnbalancedJournalError);

    expect(() =>
      assertBalancedLines([
        { accountCode: '1000', debitMinor: 100n, creditMinor: 100n },
        { accountCode: '2000', debitMinor: 0n, creditMinor: 0n },
      ]),
    ).toThrow(UnbalancedJournalError);
  });

  it('computes aging buckets accurately', () => {
    const asOf = new Date('2026-12-29T00:00:00Z');
    const buckets = computeAgingBuckets(
      [
        { dueDate: new Date('2027-01-05T00:00:00Z'), outstandingMinor: 1000n }, // current
        { dueDate: new Date('2026-12-15T00:00:00Z'), outstandingMinor: 2000n }, // 14d
        { dueDate: new Date('2026-11-10T00:00:00Z'), outstandingMinor: 3000n }, // 49d
        { dueDate: new Date('2026-10-15T00:00:00Z'), outstandingMinor: 4000n }, // 75d
        { dueDate: new Date('2026-08-01T00:00:00Z'), outstandingMinor: 5000n }, // 150d
      ],
      asOf,
    );
    expect(buckets).toEqual({
      current: 1000n,
      days0to30: 2000n,
      days31to60: 3000n,
      days61to90: 4000n,
      days90plus: 5000n,
      total: 15000n,
    });
  });
});
