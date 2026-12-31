'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PartnerFormModal, type PartnerFormData, type PartnerTier } from '@/components/PartnerFormModal';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor, parseMoneyToMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface PartnerRow extends PartnerFormData {
  wallet: {
    id: string;
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    iouCapMinor?: string;
    loanBalanceMinor?: string;
  } | null;
}

function tierLabel(tier: PartnerTier) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  return 'Sub-Dealer';
}

function childTierOf(tier: PartnerTier): PartnerTier | null {
  if (tier === 'FRANCHISE') return 'DEALER';
  if (tier === 'DEALER') return 'SUB_DEALER';
  return null;
}

function sumBalance(rows: PartnerRow[]): string {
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

function PartnerTierListContent({
  tier,
  title,
  subtitle,
  perms,
}: {
  tier: PartnerTier;
  title: string;
  subtitle: string;
  perms: Set<string>;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { currency: tenantCurrency } = useTenantCurrency();

  const canCreate = perms.has('partner.partner.create');
  const canUpdate = perms.has('partner.partner.update');
  const canReadBranches = perms.has('organization.branch.read');
  const canReadStaff = perms.has('identity.user.read');
  const canTopup = perms.has('partner.wallet.topup');
  const canAdjust = perms.has('partner.wallet.adjust');
  const canWithdraw = perms.has('partner.wallet.withdraw');

  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'ALL' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE'>('ALL');
  const [parentFilter, setParentFilter] = React.useState('ALL');

  const [modalOpen, setModalOpen] = React.useState(false);
  const [modalMode, setModalMode] = React.useState<'create' | 'edit'>('create');
  const [editingPartner, setEditingPartner] = React.useState<PartnerRow | null>(null);

  // Quick wallet modal (strict cascade actions)
  const [walletAction, setWalletAction] = React.useState<{
    partner: PartnerRow;
    type: 'deposit' | 'transfer' | 'withdraw';
  } | null>(null);
  const [walletAmount, setWalletAmount] = React.useState('');
  const [walletDesc, setWalletDesc] = React.useState('');
  const [transferToId, setTransferToId] = React.useState('');
  const [walletBusy, setWalletBusy] = React.useState(false);

  const listQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: PartnerRow[] }>('/partners')).data,
  });

  const allPartners = listQuery.data ?? [];
  const byId = new Map(allPartners.map((p) => [p.id, p]));
  const rowsForTier = allPartners.filter((p) => p.tier === tier);
  const parentTier: PartnerTier | null = tier === 'DEALER' ? 'FRANCHISE' : tier === 'SUB_DEALER' ? 'DEALER' : null;
  const parentOptions = parentTier ? allPartners.filter((p) => p.tier === parentTier) : [];
  const childTier = childTierOf(tier);

  const childCountByParent = new Map<string, number>();
  for (const pt of allPartners) {
    if (!pt.parentPartnerId) continue;
    childCountByParent.set(pt.parentPartnerId, (childCountByParent.get(pt.parentPartnerId) ?? 0) + 1);
  }

  const filtered = rowsForTier.filter((p) => {
    if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
    if (parentFilter !== 'ALL' && p.parentPartnerId !== parentFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.companyName ?? '').toLowerCase().includes(q) ||
        (p.city ?? '').toLowerCase().includes(q) ||
        (p.contactPhone ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeCount = rowsForTier.filter((p) => p.status === 'ACTIVE').length;
  const totalWallet = sumBalance(rowsForTier);
  const totalChildren = rowsForTier.reduce((acc, p) => acc + (childCountByParent.get(p.id) ?? 0), 0);

  async function handleWalletSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!walletAction) return;
    const minor = parseMoneyToMinor(walletAmount);
    if (!minor) {
      toast.push('Please enter a valid amount (for example 100 or 50.25).', 'error');
      return;
    }
    setWalletBusy(true);
    try {
      const body: Record<string, unknown> = {
        amountMinor: minor,
        idempotencyKey: `${walletAction.type}:${walletAction.partner.id}:${Date.now()}`,
        description: walletDesc.trim() || undefined,
      };
      if (walletAction.type === 'transfer') body.toPartnerId = transferToId;
      await api.post(`/wallets/${walletAction.partner.id}/${walletAction.type}`, body);
      setWalletAction(null);
      setWalletAmount('');
      setWalletDesc('');
      setTransferToId('');
      await qc.invalidateQueries({ queryKey: ['partners'] });
      await qc.invalidateQueries({ queryKey: ['wallets', 'transactions'] });
      toast.push('Wallet updated successfully.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update wallet.', 'error');
    } finally {
      setWalletBusy(false);
    }
  }

  const directChildrenForModal = walletAction
    ? allPartners.filter((x) => x.parentPartnerId === walletAction.partner.id)
    : [];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 14,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>{title}</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>{subtitle}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/ledger">
            <Button type="button" size="sm" variant="secondary">
              Ledger Reports
            </Button>
          </Link>
          {canCreate ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setModalMode('create');
                setEditingPartner(null);
                setModalOpen(true);
              }}
            >
              + New {tierLabel(tier)}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        <Card>
          <div className="isp-detail-label">Total {title}</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{rowsForTier.length}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Active</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: 'var(--isp-success)' }}>{activeCount}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Combined Ready Balance</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {formatMinor(totalWallet, tenantCurrency)}
          </div>
        </Card>
        {childTier ? (
          <Card>
            <div className="isp-detail-label">Downline {tierLabel(childTier)}s</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{totalChildren}</div>
          </Card>
        ) : null}
      </div>

      <Card className="">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: parentTier ? '2fr 1fr 1fr' : '2fr 1fr',
            gap: 10,
          }}
        >
          <Input
            label="Search"
            placeholder="Name, code, company, city, or phone…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {parentTier ? (
            <Select
              label={`Filter by Parent ${tierLabel(parentTier)}`}
              value={parentFilter}
              onChange={(e) => setParentFilter(e.target.value)}
              options={[
                { value: 'ALL', label: `All ${tierLabel(parentTier)}s` },
                ...parentOptions.map((o) => ({ value: o.id, label: `${o.name} (${o.code})` })),
              ]}
            />
          ) : null}
          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            options={[
              { value: 'ALL', label: 'All Statuses' },
              { value: 'ACTIVE', label: 'Active' },
              { value: 'SUSPENDED', label: 'Suspended' },
              { value: 'INACTIVE', label: 'Inactive' },
            ]}
          />
        </div>
      </Card>

      <div style={{ marginTop: 14 }}>
        {listQuery.isError ? (
          <ErrorState message={`Could not load ${title.toLowerCase()}.`} onRetry={() => void listQuery.refetch()} />
        ) : (
          <Table
            loading={listQuery.isLoading}
            rows={filtered}
            emptyText={`No ${title.toLowerCase()} found.`}
            columns={[
              {
                key: 'name',
                header: tierLabel(tier),
                render: (p) => (
                  <div>
                    <Link href={`/partners/${p.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                      {p.name}
                    </Link>
                    <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
                      {p.code}
                      {p.companyName ? ` · ${p.companyName}` : ''}
                    </div>
                  </div>
                ),
              },
              ...(parentTier
                ? [
                    {
                      key: 'parent',
                      header: `Parent ${tierLabel(parentTier)}`,
                      render: (p: PartnerRow) => {
                        const parent = p.parentPartnerId ? byId.get(p.parentPartnerId) : null;
                        return parent ? (
                          <Link href={`/partners/${parent.id}`} style={{ color: 'var(--isp-primary)' }}>
                            {parent.name}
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
              ...(childTier
                ? [
                    {
                      key: 'children',
                      header: `${tierLabel(childTier)}s`,
                      render: (p: PartnerRow) => childCountByParent.get(p.id) ?? 0,
                    },
                  ]
                : []),
              {
                key: 'wallet',
                header: 'Wallet Balance',
                render: (p) =>
                  p.wallet ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <strong>{formatMinor(p.wallet.availableBalanceMinor, p.wallet.currency)}</strong>
                      {p.wallet.pendingBalanceMinor !== '0' ? (
                        <span style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>
                          Pending: {formatMinor(p.wallet.pendingBalanceMinor)}
                        </span>
                      ) : null}
                      {p.wallet.heldBalanceMinor !== '0' ? (
                        <span style={{ fontSize: 11, color: 'var(--isp-warning, #b45309)' }}>
                          On hold: {formatMinor(p.wallet.heldBalanceMinor)}
                        </span>
                      ) : null}
                      {p.wallet.iouBalanceMinor !== '0' ? (
                        <span style={{ fontSize: 11, color: 'var(--isp-danger)' }}>
                          Owed back: {formatMinor(p.wallet.iouBalanceMinor)}
                        </span>
                      ) : null}
                      {p.wallet.loanBalanceMinor && p.wallet.loanBalanceMinor !== '0' ? (
                        <span style={{ fontSize: 11, color: 'var(--isp-warning, #b45309)' }}>
                          Loan: {formatMinor(p.wallet.loanBalanceMinor)}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (p) => <Badge tone={p.status === 'ACTIVE' ? 'success' : 'danger'}>{p.status}</Badge>,
              },
              {
                key: 'actions',
                header: 'Actions',
                render: (p) => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Link href={`/partners/${p.id}`}>
                      <Button type="button" size="sm" variant="secondary">
                        View
                      </Button>
                    </Link>
                    {canUpdate ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setModalMode('edit');
                          setEditingPartner(p);
                          setModalOpen(true);
                        }}
                      >
                        Edit
                      </Button>
                    ) : null}
                    {tier === 'FRANCHISE' && canTopup ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setWalletAction({ partner: p, type: 'deposit' });
                          setWalletAmount('');
                          setWalletDesc('');
                        }}
                      >
                        Deposit
                      </Button>
                    ) : null}
                    {childTier && canAdjust ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setWalletAction({ partner: p, type: 'transfer' });
                          setWalletAmount('');
                          setWalletDesc('');
                          setTransferToId('');
                        }}
                      >
                        Transfer
                      </Button>
                    ) : null}
                    {tier !== 'FRANCHISE' && canWithdraw ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setWalletAction({ partner: p, type: 'withdraw' });
                          setWalletAmount('');
                          setWalletDesc('');
                        }}
                      >
                        Withdraw
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>

      <PartnerFormModal
        open={modalOpen}
        mode={modalMode}
        initialTier={tier}
        partner={editingPartner}
        parentOptionsSource={allPartners}
        currency={editingPartner?.wallet?.currency ?? tenantCurrency}
        canReadBranches={canReadBranches}
        canReadStaff={canReadStaff}
        onClose={() => setModalOpen(false)}
        onSaved={async () => {
          await qc.invalidateQueries({ queryKey: ['partners'] });
        }}
      />

      <Modal
        open={Boolean(walletAction)}
        title={
          walletAction
            ? walletAction.type === 'deposit'
              ? `Deposit to Franchise — ${walletAction.partner.name}`
              : walletAction.type === 'transfer'
                ? `Transfer from ${walletAction.partner.name} to ${tierLabel(childTier ?? 'DEALER')}`
                : `Withdraw from ${walletAction.partner.name} (to Parent)`
            : ''
        }
        onClose={() => setWalletAction(null)}
      >
        <form onSubmit={(e) => void handleWalletSubmit(e)}>
          <div className="isp-info-box">
            Ready to Use:{' '}
            <strong>
              {formatMinor(
                walletAction?.partner.wallet?.availableBalanceMinor ?? '0',
                walletAction?.partner.wallet?.currency ?? tenantCurrency,
              )}
            </strong>
            {bigIntOrZero(walletAction?.partner.wallet?.loanBalanceMinor) > 0n ? (
              <>
                {' '}· Loan:{' '}
                <strong>
                  {formatMinor(
                    walletAction?.partner.wallet?.loanBalanceMinor ?? '0',
                    walletAction?.partner.wallet?.currency ?? tenantCurrency,
                  )}
                </strong>
              </>
            ) : null}
          </div>
          {walletAction?.type === 'transfer' ? (
            <Select
              label={`Send To (${tierLabel(childTier ?? 'DEALER')}) *`}
              required
              value={transferToId}
              onChange={(e) => setTransferToId(e.target.value)}
              options={[
                { value: '', label: `Select a ${tierLabel(childTier ?? 'DEALER').toLowerCase()}…` },
                ...directChildrenForModal.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` })),
              ]}
            />
          ) : null}
          <Input
            label={`Amount (${walletAction?.partner.wallet?.currency ?? tenantCurrency}) *`}
            type="text"
            inputMode="decimal"
            placeholder="e.g. 100 or 50.25"
            required
            value={walletAmount}
            onChange={(e) => setWalletAmount(e.target.value)}
          />
          <Input
            label="Note (optional)"
            value={walletDesc}
            onChange={(e) => setWalletDesc(e.target.value)}
            placeholder="e.g. Cash received on Monday"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setWalletAction(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={walletBusy}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function PartnerTierListPage({
  tier,
  title,
  subtitle,
}: {
  tier: PartnerTier;
  title: string;
  subtitle: string;
}) {
  return (
    <AppShell>
      {(me) => (
        <PartnerTierListContent
          tier={tier}
          title={title}
          subtitle={subtitle}
          perms={new Set(me.permissions)}
        />
      )}
    </AppShell>
  );
}
