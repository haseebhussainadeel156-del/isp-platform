/**
 * Model A partner hierarchy & wholesale rate-chain validation (G1 / G3 / WS-PRO-001 / WS-RATE-001).
 *
 * Hierarchy: ISP/Admin (null parent) -> FRANCHISE -> DEALER -> SUB_DEALER
 * One-tier-down creation enforced; lineage immutable to resellers.
 * Rate chain invariant: downstream >= upstream >= base_cost along every link.
 */

export type PartnerTier = 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';

export const TIER_ORDER: Record<PartnerTier, number> = {
  FRANCHISE: 1,
  DEALER: 2,
  SUB_DEALER: 3,
};

export const ALLOWED_CHILD_TIER: Record<PartnerTier, PartnerTier | null> = {
  FRANCHISE: 'DEALER',
  DEALER: 'SUB_DEALER',
  SUB_DEALER: null,
};

/** Validates Model A one-tier-down creation rule. */
export function validatePartnerParentTier(
  parentTier: PartnerTier | null,
  childTier: PartnerTier,
): { ok: true } | { ok: false; message: string } {
  if (parentTier === null) {
    if (childTier !== 'FRANCHISE') {
      return {
        ok: false,
        message: `Top-level partners created under the ISP must be FRANCHISE (got ${childTier}). Create DEALER under a FRANCHISE and SUB_DEALER under a DEALER.`,
      };
    }
    return { ok: true };
  }

  const expectedChild = ALLOWED_CHILD_TIER[parentTier];
  if (expectedChild === null) {
    return {
      ok: false,
      message: `${parentTier} is the lowest tier and cannot have child partners.`,
    };
  }
  if (childTier !== expectedChild) {
    return {
      ok: false,
      message: `A ${parentTier} can only create a ${expectedChild} (one-tier-down rule, got ${childTier}).`,
    };
  }
  return { ok: true };
}

/** Detects whether setting `partnerId`'s parent to `proposedParentId` introduces a cycle. */
export function wouldCreatePartnerCycle(
  parentById: ReadonlyMap<string, string | null>,
  partnerId: string,
  proposedParentId: string | null,
): boolean {
  if (proposedParentId === null) return false;
  if (proposedParentId === partnerId) return true;
  const visited = new Set<string>();
  let current: string | null = proposedParentId;
  while (current !== null) {
    if (current === partnerId) return true;
    if (visited.has(current)) return true;
    visited.add(current);
    current = parentById.get(current) ?? null;
  }
  return false;
}

export interface RateChainLink {
  readonly partnerId: string;
  readonly partnerName: string;
  readonly tier: PartnerTier;
  readonly wholesaleMinor: bigint;
}

export type RateChainValidationResult =
  | { ok: true }
  | {
      ok: false;
      code: 'BELOW_BASE_COST' | 'DOWNSTREAM_BELOW_UPSTREAM' | 'CHILD_BELOW_PARENT';
      offendingPartnerId: string;
      upstreamPartnerId: string | null;
      message: string;
    };

/**
 * Validates `downstream >= upstream >= base_cost` across an ordered root-to-leaf chain
 * (e.g. [Franchise ($18), Dealer ($24), Sub-Dealer ($28)] with baseCost = $15).
 */
export function validateWholeRateChain(
  baseCostMinor: bigint,
  chain: readonly RateChainLink[],
  directChildren: readonly RateChainLink[] = [],
): RateChainValidationResult {
  if (chain.length === 0) return { ok: true };

  const first = chain[0];
  if (first.wholesaleMinor < baseCostMinor) {
    return {
      ok: false,
      code: 'BELOW_BASE_COST',
      offendingPartnerId: first.partnerId,
      upstreamPartnerId: null,
      message: `Rate violation at ${first.partnerName} (${first.tier}): rate ${first.wholesaleMinor} is below package base cost ${baseCostMinor}.`,
    };
  }

  for (let i = 1; i < chain.length; i++) {
    const upstream = chain[i - 1];
    const downstream = chain[i];
    if (downstream.wholesaleMinor < upstream.wholesaleMinor) {
      return {
        ok: false,
        code: 'DOWNSTREAM_BELOW_UPSTREAM',
        offendingPartnerId: downstream.partnerId,
        upstreamPartnerId: upstream.partnerId,
        message: `Rate violation at ${downstream.partnerName} (${downstream.tier}): rate ${downstream.wholesaleMinor} is below upstream ${upstream.partnerName} (${upstream.tier}) rate ${upstream.wholesaleMinor}.`,
      };
    }
  }

  const target = chain[chain.length - 1];
  for (const child of directChildren) {
    if (child.wholesaleMinor < target.wholesaleMinor) {
      return {
        ok: false,
        code: 'CHILD_BELOW_PARENT',
        offendingPartnerId: child.partnerId,
        upstreamPartnerId: target.partnerId,
        message: `Rate violation at downstream child ${child.partnerName} (${child.tier}): rate ${child.wholesaleMinor} is below ${target.partnerName} (${target.tier}) rate ${target.wholesaleMinor}.`,
      };
    }
  }

  return { ok: true };
}
