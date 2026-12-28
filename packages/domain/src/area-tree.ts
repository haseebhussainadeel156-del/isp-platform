/**
 * Pure area hierarchy helpers (E1 / §9.3).
 * Prevents cycles on reparenting and builds deterministic nested tree projections.
 */

export interface AreaNodeInput {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly code: string;
  readonly areaType: string;
  readonly sortOrder: number;
  readonly status: string;
  readonly latitude?: number | null;
  readonly longitude?: number | null;
}

export interface AreaTreeNode extends AreaNodeInput {
  readonly children: AreaTreeNode[];
}

/**
 * Returns true if setting `nodeId`'s parent to `proposedParentId` would create a cycle
 * (including self-parenting or moving a node beneath one of its own descendants).
 */
export function wouldCreateAreaCycle(
  parentById: ReadonlyMap<string, string | null>,
  nodeId: string,
  proposedParentId: string | null,
): boolean {
  if (proposedParentId === null) return false;
  if (proposedParentId === nodeId) return true;

  const visited = new Set<string>();
  let current: string | null = proposedParentId;
  while (current !== null) {
    if (current === nodeId) return true;
    if (visited.has(current)) return true; // Guard against corrupt existing cycles
    visited.add(current);
    current = parentById.get(current) ?? null;
  }
  return false;
}

/**
 * Builds a deterministically sorted area forest from flat rows.
 * Nodes whose parentId is missing from `nodes` are promoted to roots.
 */
export function buildAreaTree<T extends AreaNodeInput>(nodes: readonly T[]): Array<T & { children: Array<T & { children: unknown[] }> }> {
  const byId = new Map<string, T & { children: Array<T & { children: unknown[] }> }>();
  for (const node of nodes) {
    byId.set(node.id, { ...node, children: [] });
  }

  const roots: Array<T & { children: Array<T & { children: unknown[] }> }> = [];
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId) && node.parentId !== node.id) {
      byId.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (list: Array<T & { children: Array<T & { children: unknown[] }> }>) => {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    for (const item of list) {
      sortNodes(item.children as Array<T & { children: Array<T & { children: unknown[] }> }>);
    }
  };
  sortNodes(roots);
  return roots;
}
