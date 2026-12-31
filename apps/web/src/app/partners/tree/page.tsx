'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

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

function TreeBranch({ node, depth = 0 }: { node: PartnerTreeNode; depth?: number }) {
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
        <Link href={`/partners/${node.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
          {node.name}
        </Link>
        <Badge tone="neutral">{node.code}</Badge>
        <Badge tone={node.tier === 'FRANCHISE' ? 'info' : node.tier === 'DEALER' ? 'warning' : 'neutral'}>
          {tierLabel(node.tier)}
        </Badge>
        <Badge tone={node.status === 'ACTIVE' ? 'success' : 'danger'}>{node.status}</Badge>
        {node.wallet ? (
          <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
            Wallet: <strong>{node.wallet.currency} {node.wallet.availableBalanceMinor}</strong>
          </span>
        ) : null}
      </div>
      {(node.children ?? []).length > 0 ? (
        <div style={{ marginTop: 4 }}>
          {(node.children ?? []).map((c) => (
            <TreeBranch key={c.id} node={c} depth={depth + 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function TreeContent() {
  const treeQuery = useQuery({
    queryKey: ['partners', 'tree'],
    queryFn: async () => (await api.get<{ data: PartnerTreeNode[] }>('/partners/tree')).data,
  });

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Partner Hierarchy Tree</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>
            Strict Cascade structure: ISP → Franchise → Dealer → Sub-Dealer.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Link href="/partners/franchises"><Button type="button" size="sm" variant="secondary">Franchises</Button></Link>
          <Link href="/partners/dealers"><Button type="button" size="sm" variant="secondary">Dealers</Button></Link>
          <Link href="/partners/sub-dealers"><Button type="button" size="sm" variant="secondary">Sub-Dealers</Button></Link>
          <Link href="/ledger"><Button type="button" size="sm" variant="secondary">Ledger Reports</Button></Link>
        </div>
      </div>

      {treeQuery.isLoading ? (
        <LoadingState message="Loading hierarchy tree…" />
      ) : treeQuery.isError ? (
        <ErrorState message="Could not load partner tree." onRetry={() => void treeQuery.refetch()} />
      ) : (treeQuery.data ?? []).length === 0 ? (
        <EmptyState message="No partners yet. Create a Franchise to start the hierarchy." />
      ) : (
        <Card>
          {(treeQuery.data ?? []).map((root) => (
            <TreeBranch key={root.id} node={root} />
          ))}
        </Card>
      )}
    </div>
  );
}

export default function PartnerTreePage() {
  return <AppShell>{() => <TreeContent />}</AppShell>;
}
