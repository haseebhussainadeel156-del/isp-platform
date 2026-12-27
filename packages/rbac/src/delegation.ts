/**
 * Parent-bounded delegation (decision C-21).
 *
 * Effective permissions = granted(self) ∩ effective(parent) ∩ effective(grandparent) …
 *
 * Root membership has no parent: effective(root) = granted(root).
 * Platform Owner has no membership at all: ceiling = every permission.
 *
 * Loss of a permission is immediate because authorization always recomputes
 * the current effective set. Gaining a permission requires a fresh login so
 * the session token carries the new set (see API auth guard).
 */

export function intersect(a: Iterable<string>, b: Iterable<string>): Set<string> {
  const right = new Set(b);
  const out = new Set<string>();
  for (const code of a) {
    if (right.has(code)) out.add(code);
  }
  return out;
}

export function union(a: Iterable<string>, b: Iterable<string>): Set<string> {
  return new Set<string>([...a, ...b]);
}

export function isSubset(subset: Iterable<string>, superset: Iterable<string>): boolean {
  const superSet = new Set(superset);
  for (const code of subset) {
    if (!superSet.has(code)) return false;
  }
  return true;
}

/** Permissions requested that the ceiling does not allow. */
export function missingFromCeiling(desired: Iterable<string>, ceiling: Iterable<string>): string[] {
  const allowed = new Set(ceiling);
  const missing: string[] = [];
  for (const code of desired) {
    if (!allowed.has(code) && !missing.includes(code)) missing.push(code);
  }
  return missing;
}

/** Differences useful for audit metadata: what changed between two permission sets. */
export function diffPermissions(
  before: Iterable<string>,
  after: Iterable<string>,
): { added: string[]; removed: string[] } {
  const b = new Set(before);
  const a = new Set(after);
  return {
    added: [...a].filter((x) => !b.has(x)).sort(),
    removed: [...b].filter((x) => !a.has(x)).sort(),
  };
}

export interface ChainNode {
  granted: Iterable<string>;
}

/**
 * @param chain ordered from the root membership (index 0) down to the target membership (last).
 */
export function computeEffectivePermissions(chain: readonly ChainNode[]): Set<string> {
  if (chain.length === 0) return new Set();
  let current = new Set<string>(chain[0].granted);
  for (let i = 1; i < chain.length; i++) {
    current = intersect(current, chain[i].granted);
  }
  return current;
}
