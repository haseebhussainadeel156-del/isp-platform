/**
 * Three-layer retail pricing resolution & floor validation (E5 / C-18, C-19, WS-PRICE-001/002).
 *
 * Resolution precedence:
 *   1. Customer agreed retail price (effective-dated)
 *   2. Reseller assigned retail price (on package assignment)
 *   3. Package standard retail price (global default)
 *
 * Floor rule:
 *   Every selling reseller has a floor equal to their negotiated wholesale rate.
 *   Setting a retail price below that floor is rejected unless an explicit admin override
 *   with a non-empty reason is supplied (audited by caller).
 */

import { computeProratedActivation, type CurrencyRoundingPolicy, type ProratedActivationAmounts } from './money';

export type RetailPriceSource = 'CUSTOMER_AGREED' | 'RESELLER_RETAIL' | 'PACKAGE_STANDARD';

export interface PriceLayerInput {
  readonly packageStandardRetailMinor: bigint;
  readonly resellerAssignedRetailMinor?: bigint | null;
  readonly resellerWholesaleMinor?: bigint | null;
  readonly customerAgreedRetailMinor?: bigint | null;
  readonly isAdminOverride?: boolean;
  readonly overrideReason?: string | null;
}

export interface ResolvedRetailPrice {
  readonly retailMinor: bigint;
  readonly source: RetailPriceSource;
  readonly floorMinor: bigint;
  readonly belowCost: boolean;
  readonly overrideApplied: boolean;
  readonly overrideReason: string | null;
}

export class BelowCostPriceError extends Error {
  constructor(
    readonly retailMinor: bigint,
    readonly floorMinor: bigint,
    message: string,
  ) {
    super(message);
    this.name = 'BelowCostPriceError';
  }
}

/**
 * Resolves the effective monthly retail price across the three layers and enforces
 * the wholesale floor rule unless an explicit admin override + reason is provided.
 */
export function resolveEffectivePrice(input: PriceLayerInput): ResolvedRetailPrice {
  if (input.packageStandardRetailMinor < 0n) {
    throw new Error('Package standard retail price must be non-negative.');
  }
  if (input.resellerWholesaleMinor !== null && input.resellerWholesaleMinor !== undefined && input.resellerWholesaleMinor < 0n) {
    throw new Error('Reseller wholesale price must be non-negative.');
  }
  if (input.resellerAssignedRetailMinor !== null && input.resellerAssignedRetailMinor !== undefined && input.resellerAssignedRetailMinor < 0n) {
    throw new Error('Reseller assigned retail price must be non-negative.');
  }
  if (input.customerAgreedRetailMinor !== null && input.customerAgreedRetailMinor !== undefined && input.customerAgreedRetailMinor < 0n) {
    throw new Error('Customer agreed retail price must be non-negative.');
  }

  let retailMinor: bigint;
  let source: RetailPriceSource;
  if (input.customerAgreedRetailMinor !== null && input.customerAgreedRetailMinor !== undefined) {
    retailMinor = input.customerAgreedRetailMinor;
    source = 'CUSTOMER_AGREED';
  } else if (input.resellerAssignedRetailMinor !== null && input.resellerAssignedRetailMinor !== undefined) {
    retailMinor = input.resellerAssignedRetailMinor;
    source = 'RESELLER_RETAIL';
  } else {
    retailMinor = input.packageStandardRetailMinor;
    source = 'PACKAGE_STANDARD';
  }

  const floorMinor = input.resellerWholesaleMinor ?? 0n;
  const belowCost = retailMinor < floorMinor;
  const trimmedReason = input.overrideReason?.trim() || null;

  if (belowCost) {
    if (!input.isAdminOverride) {
      throw new BelowCostPriceError(
        retailMinor,
        floorMinor,
        `Price (${retailMinor}) is below the reseller wholesale floor (${floorMinor}). Admin override with reason is required.`,
      );
    }
    if (!trimmedReason) {
      throw new BelowCostPriceError(
        retailMinor,
        floorMinor,
        'Admin override below wholesale cost requires a non-empty reason.',
      );
    }
    return {
      retailMinor,
      source,
      floorMinor,
      belowCost: true,
      overrideApplied: true,
      overrideReason: trimmedReason,
    };
  }

  return {
    retailMinor,
    source,
    floorMinor,
    belowCost: false,
    overrideApplied: Boolean(input.isAdminOverride && trimmedReason),
    overrideReason: input.isAdminOverride ? trimmedReason : null,
  };
}

export interface FullPricingCalculation {
  readonly resolved: ResolvedRetailPrice;
  readonly days: number;
  readonly currency: string;
  readonly proration: ProratedActivationAmounts;
}

/**
 * Composes 3-layer retail resolution (C-19) with fixed-30 proration (C-18 / WS-CAL-006).
 * Note: when a below-cost admin override is explicitly applied, exact customer retail is preserved
 * as the overridden amount without raising it back up to wholesale.
 */
export function calculatePricingPreview(
  input: PriceLayerInput,
  days: number,
  policy: CurrencyRoundingPolicy,
): FullPricingCalculation {
  const resolved = resolveEffectivePrice(input);
  const proration = computeProratedActivation(
    resolved.retailMinor,
    resolved.overrideApplied ? 0n : resolved.floorMinor,
    days,
    policy,
  );
  // If below-cost override was explicitly authorized, still report the real prorated wholesale deduction!
  if (resolved.overrideApplied) {
    const realProration = computeProratedActivation(resolved.retailMinor, resolved.floorMinor, days, policy);
    return {
      resolved,
      days,
      currency: policy.currency,
      proration: {
        walletDeductionMinor: realProration.walletDeductionMinor,
        exactRetailMinor: realProration.exactRetailMinor,
        suggestedCustomerMinor: proration.suggestedCustomerMinor,
        floorApplied: false,
      },
    };
  }
  return {
    resolved,
    days,
    currency: policy.currency,
    proration,
  };
}
