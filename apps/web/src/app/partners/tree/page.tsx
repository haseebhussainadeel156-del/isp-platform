'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { formatMinor } from '@/lib/money';

interface PartnerTreeNode {
  id: string;
  tier: 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';
  code: string;
  name: string;
  status: string;
  wallet?: { currency: string; availableBalanceMinor: string } | null;
  children: PartnerTreeNode[];
}

function tierLabel(tier: string) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  if (tier === 'SUB_DEALER') return 'Sub-Dealer';
  return tier;
}

function statusLabel(status: string) {
  if (status === 'ACTIVE') return 'Active';
  if (status === 'SUSPENDED') return 'Paused';
  if (status === 'INACTIVE') return 'Inactive';
  return status;
}

function matchesTree(node: PartnerTreeNode, q: string): boolean {
  if (!q) return true;
  if (
    node.name.toLowerCase().includes(q) ||
    node.code.toLowerCase().includes(q) ||
    tierLabel(node.tier).toLowerCase().includes(q)
  ) {
    return true;
  }
  return (node.children ?? []).some((c) => matchesTree(c, q));
}

function TreeBranch({
  node,
  depth = 0,
  query,
  expanded,
  onToggle,
}: {
  node: PartnerTreeNode;
  depth?: number;
  query: string;
  expanded: Set<string>;
  onToggle: (id: string) => void;
}) {
  const visibleChildren = (node.children ?? []).filter((c) => matchesTree(c, query));
  const hasChildren = (node.children ?? []).length > 0;
  const isOpen = query ? true : expanded.has(node.id);

  return (
    <div
      style={{
        marginLeft: depth * 26,
        padding: '8px 0',
        borderLeft: depth > 0 ? '2px solid var(--isp-border)' : 'none',
        paddingLeft: depth > 0 ? 14 : 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            style={{
              width: 22,
              height: 22,
              borderRadius: 4,
              border: '1px solid var(--isp-border)',
              background: 'transparent',
              cursor: 'pointer',
              fontSize: 12,
              lineHeight: 1,
            }}
          >
            {isOpen ? '−' : '+'}
          </button>
        ) : (
          <span style={{ width: 22, display: 'inline-block' }} />
        )}
        <Link href={`/partners/${node.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
          {node.name}
        </Link>
        <Badge tone="neutral">{node.code}</Badge>
        <Badge tone={node.tier === 'FRANCHISE' ? 'info' : node.tier === 'DEALER' ? 'warning' : 'neutral'}>
          {tierLabel(node.tier)}
        </Badge>
        <Badge tone={node.status === 'ACTIVE' ? 'success' : node.status === 'SUSPENDED' ? 'warning' : 'danger'}>
          {statusLabel(node.status)}
        </Badge>
        {node.wallet ? (
          <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
            Ready: <strong>{formatMinor(node.wallet.availableBalanceMinor, node.wallet.currency)}</strong>
          </span>
        ) : null}
      </div>
      {isOpen && visibleChildren.length > 0 ? (
        <div style={{ marginTop: 4 }}>
          {visibleChildren.map((c) => (
            <TreeBranch key={c.id} node={c} depth={depth + 1} query={query} expanded={expanded} onToggle={onToggle} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function collectIds(nodes: PartnerTreeNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    out.push(n.id);
    if (n.children?.length) out.push(...collectIds(n.children));
  }
  return out;
}

function TreeContent() {
  const [search, setSearch] = React.useState('');
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const initializedRef = React.useRef(false);

  const treeQuery = useQuery({
    queryKey: ['partners', 'tree'],
    queryFn: async () => (await api.get<{ data: PartnerTreeNode[] }>('/partners/tree')).data,
  });

  React.useEffect(() => {
    if (!initializedRef.current && treeQuery.data?.length) {
      setExpanded(new Set(collectIds(treeQuery.data)));
      initializedRef.current = true;
    }
  }, [treeQuery.data]);

  const query = search.trim().toLowerCase();
  const visibleRoots = (treeQuery.data ?? []).filter((r) => matchesTree(r, query));

  function toggleNode(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Partner Tree</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>
            See how your partners connect: Company → Franchise → Dealer → Sub-Dealer.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Link href="/partners/franchises"><Button type="button" size="sm" variant="secondary">Franchises</Button></Link>
          <Link href="/partners/dealers"><Button type="button" size="sm" variant="secondary">Dealers</Button></Link>
          <Link href="/partners/sub-dealers"><Button type="button" size="sm" variant="secondary">Sub-Dealers</Button></Link>
        </div>
      </div>

      {treeQuery.isLoading ? (
        <LoadingState message="Loading partner tree…" />
      ) : treeQuery.isError ? (
        <ErrorState message="Could not load partner tree." onRetry={() => void treeQuery.refetch()} />
      ) : (treeQuery.data ?? []).length === 0 ? (
        <EmptyState message="No partners yet. Create a Franchise to start building your team." />
      ) : (
        <Card>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
            <div style={{ minWidth: 240, flex: '1 1 260px' }}>
              <Input
                label="Search Partner"
                placeholder="Type a name or code…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setExpanded(new Set(collectIds(treeQuery.data ?? [])))}
            >
              Expand All
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setExpanded(new Set())}>
              Collapse All
            </Button>
          </div>
          {visibleRoots.length === 0 ? (
            <EmptyState message="No partners match your search." />
          ) : (
            visibleRoots.map((root) => (
              <TreeBranch key={root.id} node={root} query={query} expanded={expanded} onToggle={toggleNode} />
            ))
          )}
        </Card>
      )}
    </div>
  );
}

export default function PartnerTreePage() {
  return <AppShell>{() => <TreeContent />}</AppShell>;
}
