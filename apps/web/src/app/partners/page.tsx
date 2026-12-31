'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, LoadingState } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PartnerFormModal, type PartnerFormData, type PartnerTier } from '@/components/PartnerFormModal';
import { api } from '@/lib/api';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface PartnerRow extends PartnerFormData {
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
  } | null;
}

function sumMinor(rows: PartnerRow[]): string {
  let total = 0n;
  for (const r of rows) {
    if (!r.wallet) continue;
    try {
      total += BigInt(r.wallet.availableBalanceMinor || '0');
    } catch {
      // ignore
    }
  }
  return total.toString();
}

function PartnersOverviewContent({
  canCreate,
  canReadBranches,
  canReadStaff,
}: {
  canCreate: boolean;
  canReadBranches: boolean;
  canReadStaff: boolean;
}) {
  const qc = useQueryClient();
  const { currency: tenantCurrency } = useTenantCurrency();
  const [createTier, setCreateTier] = React.useState<PartnerTier | null>(null);

  const listQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: PartnerRow[] }>('/partners')).data,
  });

  if (listQuery.isLoading) return <LoadingState message="Loading partners overview…" />;
  if (listQuery.isError) return <ErrorState message="Could not load partners." onRetry={() => void listQuery.refetch()} />;

  const partners = listQuery.data ?? [];
  const franchises = partners.filter((p) => p.tier === 'FRANCHISE');
  const dealers = partners.filter((p) => p.tier === 'DEALER');
  const subDealers = partners.filter((p) => p.tier === 'SUB_DEALER');

  const cards: Array<{
    title: string;
    count: number;
    wallet: string;
    href: string;
    desc: string;
    tier: PartnerTier;
    tone: 'info' | 'warning' | 'neutral';
  }> = [
    {
      title: 'Franchises',
      count: franchises.length,
      wallet: sumMinor(franchises),
      href: '/partners/franchises',
      desc: 'Top-level partners funded directly by the ISP. They fund their Dealers.',
      tier: 'FRANCHISE',
      tone: 'info',
    },
    {
      title: 'Dealers',
      count: dealers.length,
      wallet: sumMinor(dealers),
      href: '/partners/dealers',
      desc: 'Funded by their parent Franchise. Withdrawals return upward to Franchise.',
      tier: 'DEALER',
      tone: 'warning',
    },
    {
      title: 'Sub-Dealers',
      count: subDealers.length,
      wallet: sumMinor(subDealers),
      href: '/partners/sub-dealers',
      desc: 'Funded by their parent Dealer. Withdrawals return upward to Dealer.',
      tier: 'SUB_DEALER',
      tone: 'neutral',
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Partners Overview</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>
            Strict Cascade hierarchy: <strong>ISP → Franchise → Dealer → Sub-Dealer</strong>. Open any section below to manage it.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Link href="/partners/tree">
            <Button type="button" size="sm" variant="secondary">Hierarchy Tree</Button>
          </Link>
          <Link href="/ledger">
            <Button type="button" size="sm" variant="secondary">Ledger Reports</Button>
          </Link>
        </div>
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        {cards.map((c) => (
          <Card key={c.href}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong style={{ fontSize: 16 }}>{c.title}</strong>
              <Badge tone={c.tone}>{c.count}</Badge>
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>
              {tenantCurrency} {c.wallet}
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--isp-muted)' }}>{c.desc}</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href={c.href}>
                <Button type="button" size="sm">Open {c.title}</Button>
              </Link>
              {canCreate ? (
                <Button type="button" size="sm" variant="secondary" onClick={() => setCreateTier(c.tier)}>
                  + Add
                </Button>
              ) : null}
            </div>
          </Card>
        ))}
      </div>

      <PartnerFormModal
        open={Boolean(createTier)}
        mode="create"
        initialTier={createTier ?? 'FRANCHISE'}
        parentOptionsSource={partners}
        currency={tenantCurrency}
        canReadBranches={canReadBranches}
        canReadStaff={canReadStaff}
        onClose={() => setCreateTier(null)}
        onSaved={async () => {
          await qc.invalidateQueries({ queryKey: ['partners'] });
        }}
      />
    </div>
  );
}

export default function PartnersPage() {
  return (
    <AppShell>
      {(me) => (
        <PartnersOverviewContent
          canCreate={me.permissions.includes('partner.partner.create')}
          canReadBranches={me.permissions.includes('organization.branch.read')}
          canReadStaff={me.permissions.includes('identity.user.read')}
        />
      )}
    </AppShell>
  );
}
