import { describe, expect, it } from 'vitest';
import {
  validatePartnerParentTier,
  validateWholeRateChain,
  wouldCreatePartnerCycle,
} from '../src';

describe('G1 — Model A partner hierarchy (WS-PRO-001)', () => {
  it('enforces one-tier-down creation', () => {
    expect(validatePartnerParentTier(null, 'FRANCHISE').ok).toBe(true);
    expect(validatePartnerParentTier(null, 'DEALER').ok).toBe(false);
    expect(validatePartnerParentTier(null, 'SUB_DEALER').ok).toBe(false);

    expect(validatePartnerParentTier('FRANCHISE', 'DEALER').ok).toBe(true);
    expect(validatePartnerParentTier('FRANCHISE', 'SUB_DEALER').ok).toBe(false);
    expect(validatePartnerParentTier('FRANCHISE', 'FRANCHISE').ok).toBe(false);

    expect(validatePartnerParentTier('DEALER', 'SUB_DEALER').ok).toBe(true);
    expect(validatePartnerParentTier('DEALER', 'DEALER').ok).toBe(false);

    expect(validatePartnerParentTier('SUB_DEALER', 'SUB_DEALER').ok).toBe(false);
  });

  it('prevents lineage cycles', () => {
    const parents = new Map<string, string | null>([
      ['f1', null],
      ['d1', 'f1'],
      ['s1', 'd1'],
    ]);
    expect(wouldCreatePartnerCycle(parents, 'f1', 'f1')).toBe(true);
    expect(wouldCreatePartnerCycle(parents, 'f1', 's1')).toBe(true);
    expect(wouldCreatePartnerCycle(parents, 'd1', 's1')).toBe(true);
    expect(wouldCreatePartnerCycle(parents, 's1', 'd1')).toBe(false);
  });
});

describe('G3 — whole-chain wholesale rate validation (WS-RATE-001)', () => {
  it('accepts valid $15/$18/$24/$28 chain', () => {
    const res = validateWholeRateChain(
      1500n,
      [
        { partnerId: 'f1', partnerName: 'Franchise Alpha', tier: 'FRANCHISE', wholesaleMinor: 1800n },
        { partnerId: 'd1', partnerName: 'Dealer Beta', tier: 'DEALER', wholesaleMinor: 2400n },
      ],
      [{ partnerId: 's1', partnerName: 'Sub Gamma', tier: 'SUB_DEALER', wholesaleMinor: 2800n }],
    );
    expect(res.ok).toBe(true);
  });

  it('rejects Dealer rate below Franchise upstream with exact offending link', () => {
    const res = validateWholeRateChain(1500n, [
      { partnerId: 'f1', partnerName: 'Franchise Alpha', tier: 'FRANCHISE', wholesaleMinor: 2200n },
      { partnerId: 'd1', partnerName: 'Dealer Beta', tier: 'DEALER', wholesaleMinor: 2000n },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('DOWNSTREAM_BELOW_UPSTREAM');
      expect(res.offendingPartnerId).toBe('d1');
      expect(res.message).toMatch(/Dealer Beta/);
      expect(res.message).toMatch(/Franchise Alpha/);
    }
  });

  it('rejects raising parent rate above an existing downstream child rate', () => {
    const res = validateWholeRateChain(
      1500n,
      [{ partnerId: 'f1', partnerName: 'Franchise Alpha', tier: 'FRANCHISE', wholesaleMinor: 2500n }],
      [{ partnerId: 'd1', partnerName: 'Dealer Beta', tier: 'DEALER', wholesaleMinor: 2400n }],
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('CHILD_BELOW_PARENT');
      expect(res.offendingPartnerId).toBe('d1');
    }
  });

  it('rejects rate below base cost', () => {
    const res = validateWholeRateChain(1500n, [
      { partnerId: 'f1', partnerName: 'Franchise Alpha', tier: 'FRANCHISE', wholesaleMinor: 1400n },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('BELOW_BASE_COST');
  });
});
