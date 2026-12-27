import { describe, expect, it } from 'vitest';
import {
  EXACT_MINOR_UNIT_POLICY,
  addCalendarDays,
  addMoney,
  computeIspKeepAmount,
  computeProratedActivation,
  customDaysExpiry,
  daysInMonth,
  divRoundHalfUp,
  formatCalendarDate,
  isLeapYear,
  isValidTimeZone,
  latePaymentReanchor,
  localDateKey,
  money,
  nextRollingAnchorDate,
  parseCalendarDate,
  prorateFixed30,
  roundToStepHalfUp,
  subtractMoney,
  type CurrencyRoundingPolicy,
} from '../src';

describe('money helpers', () => {
  it('adds amounts only in the same currency', () => {
    expect(addMoney(money(1050n, 'usd'), money(500n, 'USD')).amount).toBe(1550n);
  });

  it('rejects mixed currencies', () => {
    expect(() => addMoney(money(1n, 'USD'), money(1n, 'PKR'))).toThrow(/Currency mismatch/);
  });

  it('subtracts without floating point errors', () => {
    const result = subtractMoney(money(1000n, 'USD'), money(1n, 'USD'));
    expect(result.amount).toBe(999n);
    expect(result.currency).toBe('USD');
  });

  it('rejects malformed currency codes', () => {
    expect(() => money(1n, 'dollars')).toThrow(/Invalid currency/);
  });

  it('rounds half-up without floating point drift', () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(4n, 2n)).toBe(2n);
    expect(divRoundHalfUp(1n, 3n)).toBe(0n);
    expect(divRoundHalfUp(2n, 3n)).toBe(1n);
    expect(divRoundHalfUp(-5n, 2n)).toBe(-3n);
    expect(() => divRoundHalfUp(1n, 0n)).toThrow(/Division by zero/);
  });

  it('rounds to step half-up for step-enforcing currencies', () => {
    expect(roundToStepHalfUp(1084n, 10n)).toBe(1080n);
    expect(roundToStepHalfUp(1085n, 10n)).toBe(1090n);
    expect(roundToStepHalfUp(1086n, 10n)).toBe(1090n);
  });
});

describe('C-18 / WS-CAL-006 golden vectors — proration & rounding', () => {
  it('13-day USD exact-minor-unit case ($40.00 retail, $28.00 wholesale)', () => {
    // 4000 * 13 / 30 = 52000 / 30 = 1733.333... -> 1733 ($17.33)
    // 2800 * 13 / 30 = 36400 / 30 = 1213.333... -> 1213 ($12.13)
    const result = computeProratedActivation(4000n, 2800n, 13, EXACT_MINOR_UNIT_POLICY('USD', 2));
    expect(result.walletDeductionMinor).toBe(1213n);
    expect(result.exactRetailMinor).toBe(1733n);
    expect(result.suggestedCustomerMinor).toBe(1733n);
    expect(result.floorApplied).toBe(false);
  });

  it('13-day USD exact case preserving cents ($68.98 monthly -> $29.89)', () => {
    // 6898 * 13 / 30 = 89674 / 30 = 2989.133... -> 2989 ($29.89)
    expect(prorateFixed30(6898n, 13)).toBe(2989n);
  });

  it('13-day PKR step-10 suggested-round case (PKR 2500 retail, PKR 1800 wholesale)', () => {
    // Retail: 2500 * 13 / 30 = 1083.333... -> exact 1083 -> step 10 suggestion = 1080
    // Wholesale wallet: 1800 * 13 / 30 = 780 (ALWAYS exact, never step-rounded)
    const pkrPolicy: CurrencyRoundingPolicy = {
      currency: 'PKR',
      decimals: 0,
      enforceStep: true,
      priceStepMinor: 10n,
    };
    const result = computeProratedActivation(2500n, 1800n, 13, pkrPolicy);
    expect(result.walletDeductionMinor).toBe(780n);
    expect(result.exactRetailMinor).toBe(1083n);
    expect(result.suggestedCustomerMinor).toBe(1080n);
    expect(result.floorApplied).toBe(false);
  });

  it('enforces floor so step-rounded customer suggestion never drops below wholesale cost', () => {
    // Retail 1003, wholesale 1001, 30 days -> retail rounds down to 1000 < 1001 -> ceiling step = 1010
    const pkrPolicy: CurrencyRoundingPolicy = {
      currency: 'PKR',
      decimals: 0,
      enforceStep: true,
      priceStepMinor: 10n,
    };
    const result = computeProratedActivation(1003n, 1001n, 30, pkrPolicy);
    expect(result.walletDeductionMinor).toBe(1001n);
    expect(result.suggestedCustomerMinor).toBe(1010n);
    expect(result.floorApplied).toBe(true);
  });

  it('derives ISP keep-amount as exact remainder so activations reconcile to zero', () => {
    // Chain: $15 base / $18 Franchise / $24 Dealer / $28 Sub-Dealer, 13 days
    const wallet = prorateFixed30(2800n, 13); // 1213
    const dealerMargin = prorateFixed30(2800n - 2400n, 13); // 400*13/30 = 173
    const franchiseMargin = prorateFixed30(2400n - 1800n, 13); // 600*13/30 = 260
    const ispKeep = computeIspKeepAmount(wallet, [dealerMargin, franchiseMargin]);
    expect(wallet).toBe(1213n);
    expect(dealerMargin).toBe(173n);
    expect(franchiseMargin).toBe(260n);
    expect(ispKeep).toBe(780n);
    expect(ispKeep + dealerMargin + franchiseMargin).toBe(wallet);
  });

  it('rejects out-of-range activation days', () => {
    expect(() => prorateFixed30(3000n, 0)).toThrow(/1 and 365/);
    expect(() => prorateFixed30(3000n, 366)).toThrow(/1 and 365/);
    expect(() => prorateFixed30(3000n, 13.5)).toThrow(/1 and 365/);
  });
});

describe('date & anchorDay helpers (WS-CAL-001 / WS-CAL-002 / WS-T10)', () => {
  it('computes local date keys in a target timezone', () => {
    const instant = new Date('2026-12-31T20:30:00Z'); // already 1 Jan in Karachi
    expect(localDateKey(instant, 'UTC')).toBe('2026-12-31');
    expect(localDateKey(instant, 'Asia/Karachi')).toBe('2027-01-01');
  });

  it('validates IANA timezones', () => {
    expect(isValidTimeZone('Asia/Karachi')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });

  it('handles leap years and month lengths', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
  });

  it('WS-T10 golden vector: anchor 31 caps in Feb and snaps back in Mar (non-leap)', () => {
    const jan31 = parseCalendarDate('2026-01-31');
    const feb = nextRollingAnchorDate(jan31, 31);
    const mar = nextRollingAnchorDate(feb, 31);
    const apr = nextRollingAnchorDate(mar, 31);
    const may = nextRollingAnchorDate(apr, 31);
    expect(formatCalendarDate(feb)).toBe('2026-02-28');
    expect(formatCalendarDate(mar)).toBe('2026-03-31');
    expect(formatCalendarDate(apr)).toBe('2026-04-30');
    expect(formatCalendarDate(may)).toBe('2026-05-31');
  });

  it('anchor 31 caps at Feb 29 in leap year and snaps back to Mar 31', () => {
    const jan31 = parseCalendarDate('2024-01-31');
    const feb = nextRollingAnchorDate(jan31, 31);
    const mar = nextRollingAnchorDate(feb, 31);
    expect(formatCalendarDate(feb)).toBe('2024-02-29');
    expect(formatCalendarDate(mar)).toBe('2024-03-31');
  });

  it('rolls across year boundary (Dec 15 -> Jan 15)', () => {
    const dec15 = parseCalendarDate('2026-12-15');
    expect(formatCalendarDate(nextRollingAnchorDate(dec15, 15))).toBe('2027-01-15');
  });

  it('WS-T10 late payment re-anchor (Feb 20 -> period Feb 20..Mar 20, anchor 20)', () => {
    const reanchored = latePaymentReanchor(parseCalendarDate('2026-02-20'));
    expect(formatCalendarDate(reanchored.periodStart)).toBe('2026-02-20');
    expect(formatCalendarDate(reanchored.periodEnd)).toBe('2026-03-20');
    expect(reanchored.anchorDay).toBe(20);
  });

  it('adds calendar days and computes custom +N-days expiry', () => {
    expect(formatCalendarDate(addCalendarDays(parseCalendarDate('2026-01-25'), 13))).toBe('2026-02-07');
    const activation = new Date('2026-03-01T10:15:00.000Z');
    expect(customDaysExpiry(activation, 13).toISOString()).toBe('2026-03-14T10:15:00.000Z');
    expect(() => customDaysExpiry(activation, 0)).toThrow(/1 and 365/);
  });
});
