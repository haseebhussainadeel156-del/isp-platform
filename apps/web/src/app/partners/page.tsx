'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, LoadingState } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PartnerFormModal, type PartnerFormData, type PartnerTier } from '@/components/PartnerFormModal';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface PartnerRow extends PartnerFormData {
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    loanBalanceMinor?: string;
  } | null;
}

function sumField(rows: PartnerRow[], field: 'availableBalanceMinor' | 'pendingBalanceMinor' | 'heldBalanceMinor' | 'iouBalanceMinor' | 'loanBalanceMinor'): bigint {
  let total = 0n;
  for (const r of rows) {
    if (!r.wallet) continue;
    total += bigIntOrZero(r.wallet[field]);
  }
  return total;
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

  const activeCount = partners.filter((p) => p.status === 'ACTIVE').length;
  const pausedCount = partners.length - activeCount;
  const totalPending = sumField(partners, 'pendingBalanceMinor');
  const totalHeld = sumField(partners, 'heldBalanceMinor');
  const totalIou = sumField(partners, 'iouBalanceMinor');
  const totalLoan = sumField(partners, 'loanBalanceMinor');

  const cards: Array<{
    title: string;
    count: number;
    active: number;
    wallet: bigint;
    loan: bigint;
    href: string;
    desc: string;
    tier: PartnerTier;
    tone: 'info' | 'warning' | 'neutral';
  }> = [
    {
      title: 'Franchises',
      count: franchises.length,
      active: franchises.filter((p) => p.status === 'ACTIVE').length,
      wallet: sumField(franchises, 'availableBalanceMinor'),
      loan: sumField(franchises, 'loanBalanceMinor'),
      href: '/partners/franchises',
      desc: 'Top-level partners funded directly by the company. They fund their Dealers.',
      tier: 'FRANCHISE',
      tone: 'info',
    },
    {
      title: 'Dealers',
      count: dealers.length,
      active: dealers.filter((p) => p.status === 'ACTIVE').length,
      wallet: sumField(dealers, 'availableBalanceMinor'),
      loan: sumField(dealers, 'loanBalanceMinor'),
      href: '/partners/dealers',
      desc: 'Funded by their parent Franchise. Extra money returns up to their Franchise.',
      tier: 'DEALER',
      tone: 'warning',
    },
    {
      title: 'Sub-Dealers',
      count: subDealers.length,
      active: subDealers.filter((p) => p.status === 'ACTIVE').length,
      wallet: sumField(subDealers, 'availableBalanceMinor'),
      loan: sumField(subDealers, 'loanBalanceMinor'),
      href: '/partners/sub-dealers',
      desc: 'Funded by their parent Dealer. Extra money returns up to their Dealer.',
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
            Company → <strong>Franchise → Dealer → Sub-Dealer</strong>. Open any group below to manage partners and their wallets.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Link href="/partners/tree">
            <Button type="button" size="sm" variant="secondary">Partner Tree</Button>
          </Link>
          <Link href="/ledger">
            <Button type="button" size="sm" variant="secondary">Reports</Button>
          </Link>
        </div>
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        <Card>
          <div className="isp-detail-label">Total Partners</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{partners.length}</div>
          <div style={{ fontSize: 11, color: 'var(--isp-muted)', marginTop: 2 }}>
            {activeCount} active · {pausedCount} paused / inactive
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Pending (2 hrs)</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{formatMinor(totalPending, tenantCurrency)}</div>
          <div style={{ fontSize: 11, color: 'var(--isp-muted)', marginTop: 2 }}>Commissions waiting to unlock</div>
        </Card>
        <Card>
          <div className="isp-detail-label">On Hold</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{formatMinor(totalHeld, tenantCurrency)}</div>
          <div style={{ fontSize: 11, color: 'var(--isp-muted)', marginTop: 2 }}>Temporarily set aside</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Owed Back</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: totalIou > 0n ? 'var(--isp-danger)' : undefined }}>
            {formatMinor(totalIou, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-muted)', marginTop: 2 }}>Cleared on next deposit</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Loan Balance</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: totalLoan > 0n ? 'var(--isp-warning, #b45309)' : undefined }}>
            {formatMinor(totalLoan, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-muted)', marginTop: 2 }}>Tagged for visibility</div>
        </Card>
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        {cards.map((c) => (
          <Card key={c.href}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong style={{ fontSize: 16 }}>{c.title}</strong>
              <Badge tone={c.tone}>{c.count}</Badge>
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 2 }}>
              {formatMinor(c.wallet, tenantCurrency)}
            </div>
            <div style={{ fontSize: 11, color: 'var(--isp-muted)', marginBottom: 8 }}>
              {c.active} active{c.loan > 0n ? ` · Loan: ${formatMinor(c.loan, tenantCurrency)}` : ''}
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
