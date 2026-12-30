'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { CURRENCY_OPTIONS } from '@/lib/constants';
import { t } from '@/lib/i18n';

interface PartnerRow {
  id: string;
  parentPartnerId: string | null;
  tier: 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';
  code: string;
  name: string;
  status: string;
  contactEmail: string | null;
  contactPhone: string | null;
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
  } | null;
}

interface PartnerTreeNode {
  id: string;
  tier: 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';
  code: string;
  name: string;
  status: string;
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
    <div style={{ marginLeft: depth * 22, padding: '6px 0', borderLeft: depth > 0 ? '2px solid var(--isp-border)' : 'none', paddingLeft: depth > 0 ? 12 : 0 }}>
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
      {node.children.length > 0 ? (
        <div style={{ marginTop: 4 }}>
          {node.children.map((c) => (
            <TreeBranch key={c.id} node={c} depth={depth + 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PartnersContent({ canCreate }: { canCreate: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState<'FRANCHISE' | 'DEALER' | 'SUB_DEALER' | 'TREE'>('FRANCHISE');
  const [open, setOpen] = React.useState(false);

  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [tier, setTier] = React.useState<'FRANCHISE' | 'DEALER' | 'SUB_DEALER'>('FRANCHISE');
  const [parentPartnerId, setParentPartnerId] = React.useState('');
  const [contactEmail, setContactEmail] = React.useState('');
  const [contactPhone, setContactPhone] = React.useState('');
  const [currency, setCurrency] = React.useState('USD');

  const settingsQuery = useQuery({
    queryKey: ['settings', 'for-currency'],
    queryFn: async () => (await api.get<{ data: Array<{ key: string; value: unknown }> }>('/settings')).data,
  });
  React.useEffect(() => {
    const tc = settingsQuery.data?.find((s) => s.key === 'tenant.currency')?.value;
    if (typeof tc === 'string' && tc.length === 3) setCurrency(tc.toUpperCase());
  }, [settingsQuery.data]);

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

  const parentOptions =
    tier === 'DEALER'
      ? franchises
      : tier === 'SUB_DEALER'
        ? dealers
        : [];

  function openCreateForTier(nextTier: 'FRANCHISE' | 'DEALER' | 'SUB_DEALER') {
    setTier(nextTier);
    setParentPartnerId('');
    setName('');
    setCode('');
    setContactEmail('');
    setContactPhone('');
    setOpen(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/partners', {
        name,
        code,
        tier,
        parentPartnerId: tier === 'FRANCHISE' ? null : parentPartnerId || null,
        contactEmail: contactEmail.trim() || null,
        contactPhone: contactPhone.trim() || null,
        currency: currency.trim().toUpperCase() || 'USD',
      });
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['partners'] });
      toast.push(`${tierLabel(tier)} created with wallet.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Create failed', 'error');
    }
  }

  const activeRows = tab === 'FRANCHISE' ? franchises : tab === 'DEALER' ? dealers : subDealers;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 10, flexWrap: 'wrap' }}>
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
        onChange={(id) => setTab(id as typeof tab)}
        items={[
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
          emptyText={`No ${tierLabel(tab).toLowerCase()}s yet.`}
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (p) => (
                <Link href={`/partners/${p.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                  {p.name}
                </Link>
              ),
            },
            { key: 'code', header: 'Code', render: (p) => p.code },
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
              header: 'Contact',
              render: (p) => p.contactEmail || p.contactPhone || '—',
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
              header: '',
              render: (p) => (
                <Link href={`/partners/${p.id}`}>
                  <Button type="button" size="sm" variant="secondary">
                    Open Profile
                  </Button>
                </Link>
              ),
            },
          ]}
        />
      )}

      <Modal open={open} title={`Create ${tierLabel(tier)}`} onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
          <Select
            label="Tier (Model A)"
            value={tier}
            onChange={(e) => {
              setTier(e.target.value as typeof tier);
              setParentPartnerId('');
            }}
            options={[
              { value: 'FRANCHISE', label: 'Franchise (top-level under ISP)' },
              { value: 'DEALER', label: 'Dealer (under a Franchise)' },
              { value: 'SUB_DEALER', label: 'Sub-Dealer (under a Dealer)' },
            ]}
          />
          {tier !== 'FRANCHISE' ? (
            <Select
              label={tier === 'DEALER' ? 'Parent Franchise' : 'Parent Dealer'}
              required
              value={parentPartnerId}
              onChange={(e) => setParentPartnerId(e.target.value)}
              options={[
                { value: '', label: `Select ${tier === 'DEALER' ? 'franchise' : 'dealer'}…` },
                ...parentOptions.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
              ]}
            />
          ) : null}
          <Input label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Code" required placeholder={tier === 'FRANCHISE' ? 'FR-NORTH' : tier === 'DEALER' ? 'DL-01' : 'SD-01'} value={code} onChange={(e) => setCode(e.target.value)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Input label="Contact Email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
            <Input label="Contact Phone" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
          </div>
          <Select
            label="Wallet Currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            options={CURRENCY_OPTIONS.map((c) => ({ value: c.value, label: c.label }))}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function PartnersPage() {
  return <AppShell>{(me) => <PartnersContent canCreate={me.permissions.includes('partner.partner.create')} />}</AppShell>;
}
