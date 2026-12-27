/**
 * Pure money & proration helpers (C-18 / WS-CAL-003, WS-CAL-004, WS-CAL-006).
 *
 * Rules:
 * - All monetary amounts are bigint minor units (never floating point).
 * - Fixed-30 proration uses `monthly × days ÷ 30` rounded HALF-UP once per line.
 * - Reseller wallet deductions are ALWAYS exact to the currency's smallest minor unit.
 * - Customer price suggestions MAY round to a configured step (e.g. PKR multiple of 10),
 *   never below the seller's prorated wholesale cost.
 * - ISP keep-amount is derived as `walletDeduction - sum(upstreamMargins)` so books balance.
 */

export interface Money {
  /** Integer amount in the currency's smallest unit (cents, paisa, whole unit, ...). */
  readonly amount: bigint;
  /** ISO-4217 code, uppercase (e.g. "USD", "PKR"). */
  readonly currency: string;
}

export interface CurrencyRoundingPolicy {
  /** ISO-4217 uppercase currency code. */
  readonly currency: string;
  /** Number of decimal digits for minor units (e.g. 2 for USD, 0 for whole-unit PKR). */
  readonly decimals: number;
  /** When true, customer-facing suggestions round to `priceStepMinor` (WS-CAL-004). */
  readonly enforceStep: boolean;
  /** Rounding step in minor units when `enforceStep` is true (e.g. 10n for PKR step 10). */
  readonly priceStepMinor: bigint;
}

export const EXACT_MINOR_UNIT_POLICY = (currency: string, decimals = 2): CurrencyRoundingPolicy => ({
  currency: normalizeCurrency(currency),
  decimals,
  enforceStep: false,
  priceStepMinor: 1n,
});

export function normalizeCurrency(currency: string): string {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new Error(`Invalid currency code: ${currency}`);
  }
  return code;
}

export function money(amount: bigint, currency: string): Money {
  return { amount, currency: normalizeCurrency(currency) };
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount + b.amount, currency: a.currency };
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount - b.amount, currency: a.currency };
}

export function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

/**
 * Exact integer division `numerator / denominator` with round-half-up
 * (half away from zero). Avoids floating-point entirely.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new Error('Division by zero');
  }
  const negative = numerator < 0n !== denominator < 0n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/** Validates custom activation day count (WS-CAL-006: 1..365 inclusive). */
export function assertValidActivationDays(days: number): void {
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new Error(`Activation days must be an integer between 1 and 365 (got ${days})`);
  }
}

/**
 * Fixed-30 proration: `monthlyMinor × days ÷ 30`, rounded half-up once per line.
 * Used for exact reseller wallet deductions and upstream margin shares (WS-CAL-003/006).
 */
export function prorateFixed30(monthlyMinor: bigint, days: number): bigint {
  assertValidActivationDays(days);
  return divRoundHalfUp(monthlyMinor * BigInt(days), 30n);
}

/** Rounds a minor-unit amount to the nearest multiple of `stepMinor` (half-up). */
export function roundToStepHalfUp(amountMinor: bigint, stepMinor: bigint): bigint {
  if (stepMinor <= 0n) {
    throw new Error(`Rounding step must be positive (got ${stepMinor})`);
  }
  if (stepMinor === 1n) return amountMinor;
  return divRoundHalfUp(amountMinor, stepMinor) * stepMinor;
}

/** Rounds a minor-unit amount up (ceiling) to the next multiple of `stepMinor` for non-negative values. */
export function roundUpToStep(amountMinor: bigint, stepMinor: bigint): bigint {
  if (stepMinor <= 0n) {
    throw new Error(`Rounding step must be positive (got ${stepMinor})`);
  }
  if (stepMinor === 1n) return amountMinor;
  const rem = amountMinor % stepMinor;
  if (rem === 0n) return amountMinor;
  return amountMinor > 0n ? amountMinor + (stepMinor - rem) : amountMinor - rem;
}

export interface ProratedActivationAmounts {
  /** Exact prorated reseller wholesale cost in minor units (wallet deduction). */
  readonly walletDeductionMinor: bigint;
  /** Exact unrounded-to-step prorated retail amount in minor units. */
  readonly exactRetailMinor: bigint;
  /** Customer-facing suggestion respecting step policy and never below wholesale cost. */
  readonly suggestedCustomerMinor: bigint;
  /** True when the floor rule raised the suggestion above the raw rounded value. */
  readonly floorApplied: boolean;
}

/**
 * Computes C-18 / WS-CAL-006 custom-day activation amounts:
 * - Reseller wallet deduction is exact minor units (never step-rounded).
 * - Customer suggestion is exact in decimal currencies or step-rounded in step-enforcing currencies.
 * - Customer suggestion is never below the reseller's own prorated wholesale cost.
 */
export function computeProratedActivation(
  monthlyRetailMinor: bigint,
  monthlyWholesaleMinor: bigint,
  days: number,
  policy: CurrencyRoundingPolicy,
): ProratedActivationAmounts {
  if (monthlyRetailMinor < 0n || monthlyWholesaleMinor < 0n) {
    throw new Error('Monthly rates must be non-negative');
  }
  const walletDeductionMinor = prorateFixed30(monthlyWholesaleMinor, days);
  const exactRetailMinor = prorateFixed30(monthlyRetailMinor, days);
  const stepped = policy.enforceStep ? roundToStepHalfUp(exactRetailMinor, policy.priceStepMinor) : exactRetailMinor;

  if (stepped < walletDeductionMinor) {
    const floored = policy.enforceStep
      ? roundUpToStep(walletDeductionMinor, policy.priceStepMinor)
      : walletDeductionMinor;
    return {
      walletDeductionMinor,
      exactRetailMinor,
      suggestedCustomerMinor: floored,
      floorApplied: true,
    };
  }

  return {
    walletDeductionMinor,
    exactRetailMinor,
    suggestedCustomerMinor: stepped,
    floorApplied: false,
  };
}

/**
 * Derives ISP keep-amount as the exact remainder so every activation reconciles:
 * `walletDeductionMinor === ispKeep + sum(upstreamMargins)`.
 */
export function computeIspKeepAmount(walletDeductionMinor: bigint, upstreamMarginsMinor: readonly bigint[]): bigint {
  const totalMargins = upstreamMarginsMinor.reduce((sum, m) => sum + m, 0n);
  return walletDeductionMinor - totalMargins;
}
