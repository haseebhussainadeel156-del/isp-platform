'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Table, Tabs } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PartnerFormModal, type PartnerFormData, type PartnerTier } from '@/components/PartnerFormModal';
import { api } from '@/lib/api';
import { useTenantCurrency } from '@/lib/useTenantCurrency';
import { t } from '@/lib/i18n';

interface PartnerRow extends PartnerFormData {
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    iouCapMinor?: string;
  } | null;
}

interface PartnerTreeNode {
  id: string;
  tier: PartnerTier;
  code: string;
  name: string;
  status: string;
  children: PartnerTreeNode[];
}

type PartnersTab = 'ALL' | 'FRANCHISE' | 'DEALER' | 'SUB_DEALER' | 'TREE';

function normalizeTab(raw: string | null): PartnersTab {
  if (raw === 'FRANCHISE' || raw === 'DEALER' || raw === 'SUB_DEALER' || raw === 'TREE') return raw;
  return 'ALL';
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
        marginLeft: depth * 22,
        padding: '6px 0',
        borderLeft: depth > 0 ? '2px solid var(--isp-border)' : 'none',
        paddingLeft: depth > 0 ? 12 : 0,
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

function PartnersContent({
  canCreate,
  canUpdate,
  canReadBranches,
  canReadStaff,
}: {
  canCreate: boolean;
  canUpdate: boolean;
  canReadBranches: boolean;
  canReadStaff: boolean;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = normalizeTab(searchParams.get('tab'));
  const { currency: tenantCurrency } = useTenantCurrency();

  const [modalOpen, setModalOpen] = React.useState(false);
  const [modalMode, setModalMode] = React.useState<'create' | 'edit'>('create');
  const [modalTier, setModalTier] = React.useState<PartnerTier>('FRANCHISE');
  const [editingPartner, setEditingPartner] = React.useState<PartnerRow | null>(null);

  const listQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: PartnerRow[] }>('/partners')).data,
  });

  const treeQuery = useQuery({
    queryKey: ['partners', 'tree'],
    enabled: tab === 'TREE',
    queryFn: async () => (await api.get<{ data: PartnerTreeNode[] }>('/partners/tree')).data,
  });

  const partners = listQuery.data ?? [];
  const byId = new Map(partners.map((p) => [p.id, p]));
  const franchises = partners.filter((p) => p.tier === 'FRANCHISE');
  const dealers = partners.filter((p) => p.tier === 'DEALER');
  const subDealers = partners.filter((p) => p.tier === 'SUB_DEALER');

  function setTab(next: PartnersTab) {
    if (next === 'ALL') router.push('/partners');
    else router.push(`/partners?tab=${next}`);
  }

  function openCreateForTier(nextTier: PartnerTier) {
    setModalMode('create');
    setModalTier(nextTier);
    setEditingPartner(null);
    setModalOpen(true);
  }

  function openEditPartner(row: PartnerRow) {
    setModalMode('edit');
    setModalTier(row.tier);
    setEditingPartner(row);
    setModalOpen(true);
  }

  const activeRows =
    tab === 'ALL'
      ? partners
      : tab === 'FRANCHISE'
        ? franchises
        : tab === 'DEALER'
          ? dealers
          : subDealers;

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 14,
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.partners.title}</h1>
        {canCreate ? (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Button type="button" size="sm" onClick={() => openCreateForTier('FRANCHISE')}>
              + Franchise
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => openCreateForTier('DEALER')}>
              + Dealer
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => openCreateForTier('SUB_DEALER')}>
              + Sub-Dealer
            </Button>
          </div>
        ) : null}
      </div>

      <Tabs
        activeId={tab}
        onChange={(id) => setTab(id as PartnersTab)}
        items={[
          { id: 'ALL', label: `All (${partners.length})` },
          { id: 'FRANCHISE', label: `Franchises (${franchises.length})` },
          { id: 'DEALER', label: `Dealers (${dealers.length})` },
          { id: 'SUB_DEALER', label: `Sub-Dealers (${subDealers.length})` },
          { id: 'TREE', label: 'Hierarchy Tree' },
        ]}
      />

      {tab === 'TREE' ? (
        treeQuery.isLoading ? (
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
        )
      ) : listQuery.isError ? (
        <ErrorState message="Could not load partners." onRetry={() => void listQuery.refetch()} />
      ) : (
        <Table
          loading={listQuery.isLoading}
          rows={activeRows}
          emptyText={tab === 'ALL' ? 'No partners yet.' : `No ${tierLabel(tab).toLowerCase()}s yet.`}
          columns={[
            {
              key: 'name',
              header: 'Partner',
              render: (p) => (
                <div>
                  <Link href={`/partners/${p.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                    {p.name}
                  </Link>
                  {p.companyName ? (
                    <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{p.companyName}</div>
                  ) : null}
                </div>
              ),
            },
            { key: 'code', header: 'Code', render: (p) => p.code },
            ...(tab === 'ALL'
              ? [
                  {
                    key: 'tier',
                    header: 'Tier',
                    render: (p: PartnerRow) => (
                      <Badge tone={p.tier === 'FRANCHISE' ? 'info' : p.tier === 'DEALER' ? 'warning' : 'neutral'}>
                        {tierLabel(p.tier)}
                      </Badge>
                    ),
                  },
                ]
              : []),
            ...(tab !== 'FRANCHISE'
              ? [
                  {
                    key: 'parent',
                    header: 'Upstream Parent',
                    render: (p: PartnerRow) => {
                      const parent = p.parentPartnerId ? byId.get(p.parentPartnerId) : null;
                      return parent ? (
                        <Link href={`/partners/${parent.id}`} style={{ color: 'var(--isp-primary)' }}>
                          {parent.name} ({parent.code})
                        </Link>
                      ) : (
                        '—'
                      );
                    },
                  },
                ]
              : []),
            {
              key: 'contact',
              header: 'Contact / City',
              render: (p) => (
                <div>
                  <div>{p.contactPhone || p.contactEmail || '—'}</div>
                  {p.city ? <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{p.city}</div> : null}
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (p) => <Badge tone={p.status === 'ACTIVE' ? 'success' : 'danger'}>{p.status}</Badge>,
            },
            {
              key: 'bal',
              header: 'Wallet Available',
              render: (p) => (p.wallet ? `${p.wallet.currency} ${p.wallet.availableBalanceMinor}` : '—'),
            },
            {
              key: 'act',
              header: 'Actions',
              render: (p) => (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Link href={`/partners/${p.id}`}>
                    <Button type="button" size="sm" variant="secondary">
                      View Profile
                    </Button>
                  </Link>
                  {canUpdate ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => openEditPartner(p)}>
                      Edit
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      )}

      <PartnerFormModal
        open={modalOpen}
        mode={modalMode}
        initialTier={modalTier}
        partner={editingPartner}
        parentOptionsSource={partners}
        currency={editingPartner?.wallet?.currency ?? tenantCurrency}
        canReadBranches={canReadBranches}
        canReadStaff={canReadStaff}
        onClose={() => setModalOpen(false)}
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
        <React.Suspense fallback={<LoadingState message="Loading partners…" />}>
          <PartnersContent
            canCreate={me.permissions.includes('partner.partner.create')}
            canUpdate={me.permissions.includes('partner.partner.update')}
            canReadBranches={me.permissions.includes('organization.branch.read')}
            canReadStaff={me.permissions.includes('identity.user.read')}
          />
        </React.Suspense>
      )}
    </AppShell>
  );
}
