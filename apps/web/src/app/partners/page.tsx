'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface PartnerRow {
  id: string;
  parentPartnerId: string | null;
  tier: string;
  code: string;
  name: string;
  status: string;
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
  } | null;
}

interface PackageOption {
  id: string;
  name: string;
  code: string;
}

interface WalletStatement {
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    phaseNote: string;
  };
  lines: Array<{ id: string; lineType: string; amountMinor: string; description: string | null; createdAt: string }>;
}

interface AssignmentData {
  grandfatheringPolicy: string;
  assignments: Array<{
    id: string;
    packageName: string;
    packageCode: string;
    wholesaleMinor: string;
    resellerRetailMinor: string | null;
    currency: string;
    effectiveFrom: string;
  }>;
}

function PartnersContent({
  canCreate,
  canUpdate,
  canAssign,
}: {
  canCreate: boolean;
  canUpdate: boolean;
  canAssign: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [tierFilter, setTierFilter] = React.useState('ALL');
  const [selected, setSelected] = React.useState<PartnerRow | null>(null);
  const [tab, setTab] = React.useState('wallet');

  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [tier, setTier] = React.useState('FRANCHISE');
  const [parentPartnerId, setParentPartnerId] = React.useState('');

  const [assignPkgId, setAssignPkgId] = React.useState('');
  const [wholesaleMinor, setWholesaleMinor] = React.useState('');
  const [resellerRetailMinor, setResellerRetailMinor] = React.useState('');

  const [reassignOpen, setReassignOpen] = React.useState(false);
  const [reassignParentId, setReassignParentId] = React.useState('');
  const [reassignReason, setReassignReason] = React.useState('');

  const listQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: PartnerRow[] }>('/partners')).data,
  });
  const packagesQuery = useQuery({
    queryKey: ['packages', 'for-partners'],
    enabled: Boolean(selected),
    queryFn: async () => (await api.get<{ data: PackageOption[] }>('/packages')).data,
  });
  const walletQuery = useQuery({
    queryKey: ['partners', 'wallet', selected?.id],
    enabled: Boolean(selected && tab === 'wallet'),
    queryFn: async () => (await api.get<{ data: WalletStatement }>(`/partners/${selected!.id}/wallet`)).data,
  });
  const assignmentsQuery = useQuery({
    queryKey: ['partners', 'assignments', selected?.id],
    enabled: Boolean(selected && tab === 'rates'),
    queryFn: async () => (await api.get<{ data: AssignmentData }>(`/partners/${selected!.id}/assignments`)).data,
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/partners', {
        name,
        code,
        tier,
        parentPartnerId: parentPartnerId || null,
      });
      setOpen(false);
      setName('');
      setCode('');
      setParentPartnerId('');
      await qc.invalidateQueries({ queryKey: ['partners'] });
      toast.push('Partner created with wallet shell.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Create failed', 'error');
    }
  }

  async function handleAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !assignPkgId) return;
    try {
      await api.post(`/partners/${selected.id}/assignments`, {
        packageId: assignPkgId,
        wholesaleMinor: wholesaleMinor.trim(),
        resellerRetailMinor: resellerRetailMinor.trim() ? resellerRetailMinor.trim() : null,
      });
      await qc.invalidateQueries({ queryKey: ['partners', 'assignments', selected.id] });
      toast.push('Rate assignment saved (whole chain validated).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Rate chain rejected', 'error');
    }
  }

  async function handleReassignParent(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    try {
      const updated = (
        await api.post<{ data: PartnerRow }>(`/partners/${selected.id}/reassign-parent`, {
          newParentPartnerId: reassignParentId || null,
          reason: reassignReason.trim(),
        })
      ).data;
      setReassignOpen(false);
      setReassignReason('');
      setSelected({ ...selected, parentPartnerId: updated.parentPartnerId });
      await qc.invalidateQueries({ queryKey: ['partners'] });
      toast.push('Partner downline reassigned (whole rate chain validated).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Reassignment blocked', 'error');
    }
  }

  const partners = listQuery.data ?? [];
  const filteredPartners = tierFilter === 'ALL' ? partners : partners.filter((p) => p.tier === tierFilter);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.partners.title}</h1>
        {canCreate ? (
          <Button type="button" onClick={() => setOpen(true)}>
            {t.partners.createPartner}
          </Button>
        ) : null}
      </div>

      <Tabs
        activeId={tierFilter}
        onChange={setTierFilter}
        items={[
          { id: 'ALL', label: `All (${partners.length})` },
          { id: 'FRANCHISE', label: `Franchises (${partners.filter((p) => p.tier === 'FRANCHISE').length})` },
          { id: 'DEALER', label: `Dealers (${partners.filter((p) => p.tier === 'DEALER').length})` },
          { id: 'SUB_DEALER', label: `Sub-Dealers (${partners.filter((p) => p.tier === 'SUB_DEALER').length})` },
        ]}
      />

      {listQuery.isError ? (
        <ErrorState message="Could not load partners." onRetry={() => void listQuery.refetch()} />
      ) : (
        <Table
          loading={listQuery.isLoading}
          rows={filteredPartners}
          emptyText="No partners in this tier yet."
          columns={[
            { key: 'name', header: 'Name', render: (p) => <strong>{p.name}</strong> },
            { key: 'code', header: 'Code', render: (p) => p.code },
            { key: 'tier', header: 'Tier', render: (p) => <Badge tone="info">{p.tier}</Badge> },
            { key: 'status', header: 'Status', render: (p) => <Badge tone="success">{p.status}</Badge> },
            {
              key: 'bal',
              header: 'Wallet (shell)',
              render: (p) => (p.wallet ? `${p.wallet.currency} ${p.wallet.availableBalanceMinor}` : '—'),
            },
            {
              key: 'act',
              header: '',
              render: (p) => (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setAssignPkgId('');
                    setWholesaleMinor('');
                    setResellerRetailMinor('');
                    setSelected(p);
                  }}
                >
                  Manage
                </Button>
              ),
            },
          ]}
        />
      )}

      {selected ? (
        <div style={{ marginTop: 16 }}>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>
                {selected.name} <Badge tone="info">{selected.tier}</Badge>
              </h2>
              <div style={{ display: 'flex', gap: 6 }}>
                {canUpdate ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setReassignParentId(selected.parentPartnerId ?? '');
                      setReassignReason('');
                      setReassignOpen(true);
                    }}
                  >
                    Reassign Parent
                  </Button>
                ) : null}
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(null)}>
                  Close
                </Button>
              </div>
            </div>
            <Tabs
              activeId={tab}
              onChange={setTab}
              items={[
                { id: 'wallet', label: 'Wallet Statement' },
                { id: 'rates', label: 'Package Rate Assignments' },
              ]}
            />
            {tab === 'wallet' && walletQuery.isError ? (
              <ErrorState message="Could not load wallet statement." onRetry={() => void walletQuery.refetch()} />
            ) : null}
            {tab === 'wallet' && walletQuery.data ? (
              <div>
                <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginBottom: 10 }}>
                  {walletQuery.data.wallet.phaseNote}
                </div>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, fontSize: 13 }}>
                  <span>Available: <strong>{walletQuery.data.wallet.currency} {walletQuery.data.wallet.availableBalanceMinor}</strong></span>
                  <span>Pending (2h): <strong>{walletQuery.data.wallet.pendingBalanceMinor}</strong></span>
                  <span>Held: <strong>{walletQuery.data.wallet.heldBalanceMinor}</strong></span>
                  <span>IOU: <strong>{walletQuery.data.wallet.iouBalanceMinor}</strong></span>
                </div>
                {walletQuery.data.lines.length === 0 ? (
                  <EmptyState message="No wallet journal lines yet." />
                ) : (
                  <Table
                    rows={walletQuery.data.lines}
                    columns={[
                      { key: 'type', header: 'Type', render: (l) => l.lineType },
                      { key: 'amt', header: 'Amount (minor)', render: (l) => l.amountMinor },
                      { key: 'desc', header: 'Description', render: (l) => l.description ?? '—' },
                    ]}
                  />
                )}
              </div>
            ) : null}

            {tab === 'rates' ? (
              assignmentsQuery.isError ? (
                <ErrorState message="Could not load rate assignments." onRetry={() => void assignmentsQuery.refetch()} />
              ) : (
              <div>
                {assignmentsQuery.data ? (
                  <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginBottom: 8 }}>
                    Grandfathering policy: <strong>{assignmentsQuery.data.grandfatheringPolicy}</strong>
                  </div>
                ) : null}
                <Table
                  rows={assignmentsQuery.data?.assignments ?? []}
                  emptyText="No package rates assigned yet."
                  columns={[
                    { key: 'pkg', header: 'Package', render: (a) => `${a.packageName} (${a.packageCode})` },
                    { key: 'ws', header: 'Wholesale (minor)', render: (a) => `${a.currency} ${a.wholesaleMinor}` },
                    { key: 'ret', header: 'Reseller Retail', render: (a) => a.resellerRetailMinor ?? '—' },
                    { key: 'eff', header: 'Effective', render: (a) => new Date(a.effectiveFrom).toLocaleDateString() },
                  ]}
                />
                {canAssign ? (
                  <form onSubmit={(e) => void handleAssign(e)} style={{ marginTop: 14 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                      <Select
                        label="Package"
                        required
                        value={assignPkgId}
                        onChange={(e) => setAssignPkgId(e.target.value)}
                        options={[
                          { value: '', label: 'Select package…' },
                          ...(packagesQuery.data ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
                        ]}
                      />
                      <Input
                        label="Wholesale (minor)"
                        type="number"
                        required
                        value={wholesaleMinor}
                        onChange={(e) => setWholesaleMinor(e.target.value)}
                      />
                      <Input
                        label="Reseller Retail (minor)"
                        type="number"
                        value={resellerRetailMinor}
                        onChange={(e) => setResellerRetailMinor(e.target.value)}
                      />
                    </div>
                    <Button type="submit" size="sm">
                      Save Rate Assignment
                    </Button>
                  </form>
                ) : null}
              </div>
              )
            ) : null}
          </Card>
        </div>
      ) : null}

      <Modal open={open} title={t.partners.createPartner} onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
          <Input label="Partner Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Code" required placeholder="FR-NORTH" value={code} onChange={(e) => setCode(e.target.value)} />
          <Select
            label="Tier (Model A)"
            value={tier}
            onChange={(e) => setTier(e.target.value)}
            options={[
              { value: 'FRANCHISE', label: 'Franchise' },
              { value: 'DEALER', label: 'Dealer' },
              { value: 'SUB_DEALER', label: 'Sub-Dealer' },
            ]}
          />
          <Select
            label="Parent Partner"
            value={parentPartnerId}
            onChange={(e) => setParentPartnerId(e.target.value)}
            options={[
              { value: '', label: '(Top-level under ISP — Franchise only)' },
              ...partners.map((p) => ({ value: p.id, label: `${p.name} (${p.tier})` })),
            ]}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={reassignOpen} title={`Reassign Parent — ${selected?.name ?? ''}`} onClose={() => setReassignOpen(false)}>
        <form onSubmit={(e) => void handleReassignParent(e)}>
          <p style={{ marginTop: 0, fontSize: 12, color: 'var(--isp-muted)' }}>
            Admin downline migration validates the entire rate chain (<code>downstream ≥ new upstream ≥ base</code>) before committing.
          </p>
          <Select
            label="New Parent Partner"
            value={reassignParentId}
            onChange={(e) => setReassignParentId(e.target.value)}
            options={[
              { value: '', label: '(Top-level under ISP — Franchise only)' },
              ...partners
                .filter((p) => p.id !== selected?.id)
                .map((p) => ({ value: p.id, label: `${p.name} (${p.tier})` })),
            ]}
          />
          <Input
            label="Reason (audited)"
            required
            value={reassignReason}
            onChange={(e) => setReassignReason(e.target.value)}
            placeholder="Territory restructuring"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setReassignOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">Reassign</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function PartnersPage() {
  return (
    <AppShell>
      {(me) => (
        <PartnersContent
          canCreate={me.permissions.includes('partner.partner.create')}
          canUpdate={me.permissions.includes('partner.partner.update')}
          canAssign={me.permissions.includes('catalog.price.assign')}
        />
      )}
    </AppShell>
  );
}
