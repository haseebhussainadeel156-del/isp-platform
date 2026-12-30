/**
 * Per-tenant Tax Engine (I5 / C-20 / WS-TAX-001..006).
 *
 * - Blank by default (no jurisdiction presets).
 * - Supports EXCLUSIVE and INCLUSIVE modes per component.
 * - Supports compound (stacking by ascending priority) and non-compound modes.
 * - Exact bigint minor-unit arithmetic with HALF_UP / HALF_EVEN / TRUNCATE rounding.
 */

export type TaxComponentMode = 'EXCLUSIVE' | 'INCLUSIVE';
export type TaxRoundingMode = 'HALF_UP' | 'HALF_EVEN' | 'TRUNCATE';
export type TaxApplicability = 'RECURRING' | 'ONE_TIME' | 'FEE';

export interface TaxComponentDef {
  readonly id: string;
  readonly name: string;
  /** Rate in basis points: 100 bps = 1%, 1500 bps = 15%, 1700 bps = 17%. */
  readonly rateBps: number;
  readonly mode: TaxComponentMode;
  /** Ascending order for compound stacking. */
  readonly priority: number;
  readonly roundingMode: TaxRoundingMode;
  readonly appliesTo: readonly TaxApplicability[];
}

export interface TaxConfig {
  readonly registrationNumber?: string | null;
  readonly compound: boolean;
  readonly components: readonly TaxComponentDef[];
}

export interface TaxLineResult {
  readonly componentId: string;
  readonly name: string;
  readonly rateBps: number;
  readonly mode: TaxComponentMode;
  readonly taxableBaseMinor: bigint;
  readonly taxMinor: bigint;
}

export interface TaxCalculationResult {
  readonly netMinor: bigint;
  readonly taxMinor: bigint;
  readonly totalMinor: bigint;
  readonly taxMode: 'EXEMPT' | 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE' | 'MIXED';
  readonly lines: TaxLineResult[];
}

export function divRound(numerator: bigint, denominator: bigint, mode: TaxRoundingMode): bigint {
  if (denominator <= 0n) throw new Error('Tax denominator must be positive.');
  const neg = numerator < 0n;
  const absNum = neg ? -numerator : numerator;
  const q = absNum / denominator;
  const r = absNum % denominator;
  if (r === 0n) return neg ? -q : q;

  let rounded = q;
  if (mode === 'HALF_UP') {
    if (r * 2n >= denominator) rounded = q + 1n;
  } else if (mode === 'HALF_EVEN') {
    const cmp = r * 2n;
    if (cmp > denominator || (cmp === denominator && q % 2n === 1n)) {
      rounded = q + 1n;
    }
  }
  // TRUNCATE keeps q
  return neg ? -rounded : rounded;
}

export function calculateTaxBreakdown(input: {
  amountMinor: bigint;
  config: TaxConfig;
  applicability?: TaxApplicability;
  exempt?: boolean;
}): TaxCalculationResult {
  if (input.amountMinor < 0n) throw new Error('Taxable amount must be non-negative.');
  if (input.exempt) {
    return {
      netMinor: input.amountMinor,
      taxMinor: 0n,
      totalMinor: input.amountMinor,
      taxMode: 'EXEMPT',
      lines: [],
    };
  }

  const applicability = input.applicability ?? 'RECURRING';
  const active = [...input.config.components]
    .filter((c) => c.rateBps > 0 && c.appliesTo.includes(applicability))
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

  if (active.length === 0) {
    return {
      netMinor: input.amountMinor,
      taxMinor: 0n,
      totalMinor: input.amountMinor,
      taxMode: 'NONE',
      lines: [],
    };
  }

  const hasIncl = active.some((c) => c.mode === 'INCLUSIVE');
  const hasExcl = active.some((c) => c.mode === 'EXCLUSIVE');
  const taxMode = hasIncl && hasExcl ? 'MIXED' : hasIncl ? 'INCLUSIVE' : 'EXCLUSIVE';

  // Pure inclusive calculation: net = total / (1 + sum(rates))
  if (hasIncl && !hasExcl) {
    const totalRateBps = active.reduce((sum, c) => sum + BigInt(c.rateBps), 0n);
    const primaryRound = active[0].roundingMode;
    const netMinor = divRound(input.amountMinor * 10000n, 10000n + totalRateBps, primaryRound);
    const totalTaxMinor = input.amountMinor - netMinor;

    const lines: TaxLineResult[] = [];
    let allocated = 0n;
    for (let i = 0; i < active.length; i++) {
      const comp = active[i];
      const taxMinor =
        i === active.length - 1
          ? totalTaxMinor - allocated
          : divRound(totalTaxMinor * BigInt(comp.rateBps), totalRateBps, comp.roundingMode);
      allocated += taxMinor;
      lines.push({
        componentId: comp.id,
        name: comp.name,
        rateBps: comp.rateBps,
        mode: comp.mode,
        taxableBaseMinor: netMinor,
        taxMinor,
      });
    }
    return { netMinor, taxMinor: totalTaxMinor, totalMinor: input.amountMinor, taxMode, lines };
  }

  // Mixed: strip inclusive components from amountMinor first, then apply exclusive components on top.
  if (taxMode === 'MIXED') {
    const inclusiveComps = active.filter((c) => c.mode === 'INCLUSIVE');
    const exclusiveComps = active.filter((c) => c.mode === 'EXCLUSIVE');
    const inclusiveRateBps = inclusiveComps.reduce((s, c) => s + BigInt(c.rateBps), 0n);
    const primaryRound = inclusiveComps[0]?.roundingMode ?? 'HALF_UP';
    const netMinor = divRound(input.amountMinor * 10000n, 10000n + inclusiveRateBps, primaryRound);
    const inclusiveTaxTotal = input.amountMinor - netMinor;

    const lines: TaxLineResult[] = [];
    let allocated = 0n;
    for (let i = 0; i < inclusiveComps.length; i++) {
      const comp = inclusiveComps[i];
      const taxMinor =
        i === inclusiveComps.length - 1
          ? inclusiveTaxTotal - allocated
          : divRound(inclusiveTaxTotal * BigInt(comp.rateBps), inclusiveRateBps, comp.roundingMode);
      allocated += taxMinor;
      lines.push({
        componentId: comp.id,
        name: comp.name,
        rateBps: comp.rateBps,
        mode: comp.mode,
        taxableBaseMinor: netMinor,
        taxMinor,
      });
    }

    let runningSubtotal = input.amountMinor;
    let exclusiveTaxTotal = 0n;
    for (const comp of exclusiveComps) {
      const base = input.config.compound ? runningSubtotal : netMinor;
      const taxMinor = divRound(base * BigInt(comp.rateBps), 10000n, comp.roundingMode);
      lines.push({
        componentId: comp.id,
        name: comp.name,
        rateBps: comp.rateBps,
        mode: comp.mode,
        taxableBaseMinor: base,
        taxMinor,
      });
      exclusiveTaxTotal += taxMinor;
      if (input.config.compound) runningSubtotal += taxMinor;
    }

    const totalTax = inclusiveTaxTotal + exclusiveTaxTotal;
    return {
      netMinor,
      taxMinor: totalTax,
      totalMinor: netMinor + totalTax,
      taxMode,
      lines,
    };
  }

  // Exclusive only
  const netMinor = input.amountMinor;
  let runningSubtotal = netMinor;
  let totalTax = 0n;
  const lines: TaxLineResult[] = [];

  for (const comp of active) {
    const base = input.config.compound ? runningSubtotal : netMinor;
    const taxMinor = divRound(base * BigInt(comp.rateBps), 10000n, comp.roundingMode);
    lines.push({
      componentId: comp.id,
      name: comp.name,
      rateBps: comp.rateBps,
      mode: comp.mode,
      taxableBaseMinor: base,
      taxMinor,
    });
    totalTax += taxMinor;
    if (input.config.compound) runningSubtotal += taxMinor;
  }

  return {
    netMinor,
    taxMinor: totalTax,
    totalMinor: netMinor + totalTax,
    taxMode,
    lines,
  };
}
