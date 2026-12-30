/**
 * Dynamic time/day bandwidth allocation engine (E4 / §11.3).
 * Pure functions handling timezone boundaries, DST transitions, overlap precedence,
 * no-match fallback, minimum transition debounce, and offline reconciliation.
 */

export interface BandwidthRate {
  readonly downloadKbps: number;
  readonly uploadKbps: number;
  readonly burstDownloadKbps?: number | null;
  readonly burstUploadKbps?: number | null;
  readonly queuePriority?: number | null;
}

export type OverlapStrategy = 'HIGHEST_PRIORITY' | 'MOST_SPECIFIC' | 'LOWEST_RATE';

export interface AllocationRule {
  readonly id: string;
  readonly name: string;
  /** Days of week where rule applies: 0 = Sunday .. 6 = Saturday. */
  readonly daysOfWeek: readonly number[];
  /** Inclusive start minute in local day (0..1439). */
  readonly startMinute: number;
  /** Exclusive end minute in local day (1..1440). */
  readonly endMinute: number;
  /** Higher integer wins under HIGHEST_PRIORITY. */
  readonly priority: number;
  readonly enabled: boolean;
  readonly rate: BandwidthRate;
}

export interface AllocationEvalConfig {
  readonly overlapStrategy?: OverlapStrategy;
  /** Fallback rate when no enabled rule matches; defaults to policy baseRate. */
  readonly fallbackRate?: BandwidthRate | null;
  /** Minimum seconds between consecutive policy transitions to prevent CoA loops. */
  readonly minDebounceSeconds?: number;
}

export interface LocalWallTime {
  readonly dayOfWeek: number; // 0 = Sun .. 6 = Sat
  readonly hour: number;
  readonly minute: number;
  readonly minuteOfDay: number;
  readonly localDate: string; // YYYY-MM-DD
  readonly offsetLabel: string;
}

export interface AllocationResolution {
  readonly instantIso: string;
  readonly timeZone: string;
  readonly localTime: LocalWallTime;
  readonly source: 'RULE' | 'BASE_FALLBACK' | 'CUSTOM_FALLBACK';
  readonly matchedRuleId: string | null;
  readonly matchedRuleName: string | null;
  readonly competingRuleIds: string[];
  readonly effectiveRate: BandwidthRate;
  readonly dstActiveChangedNearby: boolean;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Extracts tenant-local weekday + hour/minute cleanly across DST shifts via Intl.DateTimeFormat. */
export function getLocalWallTime(instant: Date, timeZone: string): LocalWallTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'shortOffset',
  }).formatToParts(instant);

  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  const dayOfWeek = WEEKDAY_MAP[pick('weekday')];
  if (dayOfWeek === undefined || Number.isNaN(hour) || Number.isNaN(minute)) {
    throw new Error(`Failed to resolve local wall time for timezone "${timeZone}"`);
  }
  return {
    dayOfWeek,
    hour,
    minute,
    minuteOfDay: hour * 60 + minute,
    localDate: `${pick('year')}-${pick('month')}-${pick('day')}`,
    offsetLabel: pick('timeZoneName'),
  };
}

/** Validates a single allocation rule's day and minute interval invariants. */
export function validateAllocationRule(rule: AllocationRule): { ok: true } | { ok: false; error: string } {
  if (!rule.daysOfWeek || rule.daysOfWeek.length === 0) {
    return { ok: false, error: `Rule "${rule.name}": at least one day of week is required.` };
  }
  for (const d of rule.daysOfWeek) {
    if (!Number.isInteger(d) || d < 0 || d > 6) {
      return { ok: false, error: `Rule "${rule.name}": invalid dayOfWeek ${d} (expected 0..6).` };
    }
  }
  if (!Number.isInteger(rule.startMinute) || rule.startMinute < 0 || rule.startMinute > 1439) {
    return { ok: false, error: `Rule "${rule.name}": startMinute must be 0..1439.` };
  }
  if (!Number.isInteger(rule.endMinute) || rule.endMinute < 1 || rule.endMinute > 1440) {
    return { ok: false, error: `Rule "${rule.name}": endMinute must be 1..1440.` };
  }
  if (rule.endMinute <= rule.startMinute) {
    return {
      ok: false,
      error: `Rule "${rule.name}": endMinute (${rule.endMinute}) must be greater than startMinute (${rule.startMinute}). Split overnight windows across days.`,
    };
  }
  if (rule.rate.downloadKbps <= 0 || rule.rate.uploadKbps <= 0) {
    return { ok: false, error: `Rule "${rule.name}": downloadKbps and uploadKbps must be positive.` };
  }
  return { ok: true };
}

function compareRules(a: AllocationRule, b: AllocationRule, strategy: OverlapStrategy): number {
  const spanA = a.endMinute - a.startMinute;
  const spanB = b.endMinute - b.startMinute;

  if (strategy === 'MOST_SPECIFIC') {
    if (spanA !== spanB) return spanA - spanB;
    if (a.priority !== b.priority) return b.priority - a.priority;
  } else if (strategy === 'LOWEST_RATE') {
    if (a.rate.downloadKbps !== b.rate.downloadKbps) return a.rate.downloadKbps - b.rate.downloadKbps;
    if (a.rate.uploadKbps !== b.rate.uploadKbps) return a.rate.uploadKbps - b.rate.uploadKbps;
    if (a.priority !== b.priority) return b.priority - a.priority;
  } else {
    // HIGHEST_PRIORITY (default)
    if (a.priority !== b.priority) return b.priority - a.priority;
    if (spanA !== spanB) return spanA - spanB;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Pure evaluation engine: given a UTC instant, timezone, base policy rate, and
 * allocation rules, returns the exact effective bandwidth rate and winning rule.
 */
export function resolveAllocationAt(
  instant: Date,
  timeZone: string,
  baseRate: BandwidthRate,
  rules: readonly AllocationRule[],
  config: AllocationEvalConfig = {},
): AllocationResolution {
  const strategy: OverlapStrategy = config.overlapStrategy ?? 'HIGHEST_PRIORITY';
  const localTime = getLocalWallTime(instant, timeZone);

  // Detect DST offset boundary within ±1 hour for observability/auditability
  const prevHourOffset = getLocalWallTime(new Date(instant.getTime() - 3600_000), timeZone).offsetLabel;
  const nextHourOffset = getLocalWallTime(new Date(instant.getTime() + 3600_000), timeZone).offsetLabel;
  const dstActiveChangedNearby = prevHourOffset !== localTime.offsetLabel || nextHourOffset !== localTime.offsetLabel;

  const matching = rules.filter(
    (rule) =>
      rule.enabled &&
      rule.daysOfWeek.includes(localTime.dayOfWeek) &&
      localTime.minuteOfDay >= rule.startMinute &&
      localTime.minuteOfDay < rule.endMinute,
  );

  if (matching.length === 0) {
    const customFallback = config.fallbackRate ?? null;
    return {
      instantIso: instant.toISOString(),
      timeZone,
      localTime,
      source: customFallback ? 'CUSTOM_FALLBACK' : 'BASE_FALLBACK',
      matchedRuleId: null,
      matchedRuleName: null,
      competingRuleIds: [],
      effectiveRate: customFallback ?? baseRate,
      dstActiveChangedNearby,
    };
  }

  const ordered = [...matching].sort((a, b) => compareRules(a, b, strategy));
  const winner = ordered[0];
  return {
    instantIso: instant.toISOString(),
    timeZone,
    localTime,
    source: 'RULE',
    matchedRuleId: winner.id,
    matchedRuleName: winner.name,
    competingRuleIds: ordered.slice(1).map((r) => r.id),
    effectiveRate: winner.rate,
    dstActiveChangedNearby,
  };
}

export interface DebounceDecision {
  readonly apply: boolean;
  readonly reason: 'NO_CHANGE' | 'FIRST_EVALUATION' | 'DEBOUNCED' | 'TRANSITION_ALLOWED';
  readonly remainingDebounceSeconds: number;
}

/**
 * Prevents rapid CoA loops (§11.3): skips applying a different rule if the last
 * applied transition occurred less than `minDebounceSeconds` ago.
 */
export function evaluateTransitionDebounce(
  previousTransitionAt: Date | null,
  previousRuleId: string | null,
  candidateInstant: Date,
  candidateRuleId: string | null,
  minDebounceSeconds: number,
): DebounceDecision {
  if (!previousTransitionAt) {
    return { apply: true, reason: 'FIRST_EVALUATION', remainingDebounceSeconds: 0 };
  }
  if (previousRuleId === candidateRuleId) {
    return { apply: false, reason: 'NO_CHANGE', remainingDebounceSeconds: 0 };
  }
  if (minDebounceSeconds <= 0) {
    return { apply: true, reason: 'TRANSITION_ALLOWED', remainingDebounceSeconds: 0 };
  }
  const elapsedSeconds = Math.floor((candidateInstant.getTime() - previousTransitionAt.getTime()) / 1000);
  if (elapsedSeconds < minDebounceSeconds) {
    return {
      apply: false,
      reason: 'DEBOUNCED',
      remainingDebounceSeconds: minDebounceSeconds - Math.max(0, elapsedSeconds),
    };
  }
  return { apply: true, reason: 'TRANSITION_ALLOWED', remainingDebounceSeconds: 0 };
}

/**
 * Reconciles a subscriber who was offline across one or more transitions:
 * jumps directly to the single current effective rule rather than replaying stale changes.
 */
export function reconcileOfflineTransition(
  lastEffectiveRuleId: string | null,
  lastTransitionAt: Date | null,
  nowInstant: Date,
  timeZone: string,
  baseRate: BandwidthRate,
  rules: readonly AllocationRule[],
  config: AllocationEvalConfig = {},
): { resolution: AllocationResolution; debounce: DebounceDecision } {
  const resolution = resolveAllocationAt(nowInstant, timeZone, baseRate, rules, config);
  const debounce = evaluateTransitionDebounce(
    lastTransitionAt,
    lastEffectiveRuleId,
    nowInstant,
    resolution.matchedRuleId,
    config.minDebounceSeconds ?? 0,
  );
  return { resolution, debounce };
}
