'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface PartnerWalletRow {
  id: string;
  parentPartnerId: string | null;
  tier: 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';
  code: string;
  name: string;
  status: string;
  wallet: {
    id: string;
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    iouCapMinor?: string;
  } | null;
}

interface WalletStatementPayload {
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    iouCapMinor: string;
  };
  lines: Array<{
    id: string;
    lineType: string;
    amountMinor: string;
    description: string | null;
    createdAt: string;
  }>;
}

interface WalletTransactionRow {
  id: string;
  partnerId: string | null;
  partnerName: string;
  partnerCode: string;
  partnerTier: string;
  lineType: string;
  amountMinor: string;
  currency: string;
  description: string | null;
  createdAt: string;
}

function tierLabel(tier: string) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  if (tier === 'SUB_DEALER') return 'Sub-Dealer';
  return tier;
}

function sumMinor(
  rows: PartnerWalletRow[],
  key: 'availableBalanceMinor' | 'pendingBalanceMinor' | 'heldBalanceMinor' | 'iouBalanceMinor',
): string {
  let total = 0n;
  for (const r of rows) {
    if (!r.wallet) continue;
    try {
      total += BigInt(r.wallet[key] ?? '0');
    } catch {
      // ignore
    }
  }
  return total.toString();
}

function WalletsContent({
  canTopup,
  canAdjust,
  canWithdraw,
}: {
  canTopup: boolean;
  canAdjust: boolean;
  canWithdraw: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { currency: tenantCurrency } = useTenantCurrency();

  const [mainTab, setMainTab] = React.useState<'wallets' | 'transactions'>('wallets');
  const [tierFilter, setTierFilter] = React.useState<'ALL' | 'FRANCHISE' | 'DEALER' | 'SUB_DEALER'>('ALL');
  const [balanceFilter, setBalanceFilter] = React.useState<'ALL' | 'NON_ZERO' | 'ZERO' | 'HAS_IOU'>('ALL');
  const [search, setSearch] = React.useState('');
  const [txTypeFilter, setTxTypeFilter] = React.useState('ALL');

  const [actionPartner, setActionPartner] = React.useState<PartnerWalletRow | null>(null);
  const [actionType, setActionType] = React.useState<'deposit' | 'admin-credit' | 'transfer' | 'withdraw' | null>(null);
  const [amount, setAmount] = React.useState('');
  const [desc, setDesc] = React.useState('');
  const [creditKind, setCreditKind] = React.useState<'PROMO' | 'LOAN'>('PROMO');
  const [transferToId, setTransferToId] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const [statementPartner, setStatementPartner] = React.useState<PartnerWalletRow | null>(null);

  const partnersQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: PartnerWalletRow[] }>('/partners')).data,
  });

  const txQuery = useQuery({
    queryKey: ['wallets', 'transactions', txTypeFilter],
    enabled: mainTab === 'transactions',
    queryFn: async () =>
      (
        await api.get<{ data: WalletTransactionRow[] }>('/wallets/transactions', {
          ...(txTypeFilter !== 'ALL' ? { lineType: txTypeFilter } : {}),
          limit: 100,
        })
      ).data,
  });

  const statementQuery = useQuery({
    queryKey: ['partners', 'wallet', statementPartner?.id],
    enabled: Boolean(statementPartner),
    queryFn: async () =>
      (await api.get<{ data: WalletStatementPayload }>(`/partners/${statementPartner!.id}/wallet`)).data,
  });

  const allPartners = partnersQuery.data ?? [];
  const byId = new Map(allPartners.map((p) => [p.id, p]));
  const franchises = allPartners.filter((p) => p.tier === 'FRANCHISE');
  const dealers = allPartners.filter((p) => p.tier === 'DEALER');
  const subDealers = allPartners.filter((p) => p.tier === 'SUB_DEALER');

  const filtered = allPartners.filter((p) => {
    if (tierFilter !== 'ALL' && p.tier !== tierFilter) return false;
    if (balanceFilter === 'NON_ZERO' && (!p.wallet || p.wallet.availableBalanceMinor === '0')) return false;
    if (balanceFilter === 'ZERO' && p.wallet && p.wallet.availableBalanceMinor !== '0') return false;
    if (balanceFilter === 'HAS_IOU' && (!p.wallet || p.wallet.iouBalanceMinor === '0')) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
    }
    return true;
  });

  const directChildren = actionPartner
    ? allPartners.filter((x) => x.parentPartnerId === actionPartner.id)
    : [];

  function openAction(partner: PartnerWalletRow, type: 'deposit' | 'admin-credit' | 'transfer' | 'withdraw') {
    setActionPartner(partner);
    setActionType(type);
    setAmount('');
    setDesc('');
    setCreditKind('PROMO');
    setTransferToId('');
  }

  async function handleActionSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!actionPartner || !actionType) return;
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        amountMinor: amount.trim(),
        idempotencyKey: `${actionType}:${actionPartner.id}:${Date.now()}`,
        description: desc.trim() || undefined,
      };
      if (actionType === 'admin-credit') body.creditKind = creditKind;
      if (actionType === 'transfer') body.toPartnerId = transferToId;
      await api.post(`/wallets/${actionPartner.id}/${actionType}`, body);
      setActionPartner(null);
      setActionType(null);
      await qc.invalidateQueries({ queryKey: ['partners'] });
      await qc.invalidateQueries({ queryKey: ['wallets', 'transactions'] });
      toast.push('Wallet transaction posted.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Wallet transaction failed', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  const actionTitle =
    actionType === 'deposit'
      ? 'Deposit Funds (ISP → Franchise)'
      : actionType === 'admin-credit'
        ? 'Admin Credit (Loan / Promo → Franchise)'
        : actionType === 'transfer'
          ? 'Transfer Downward (Parent → Direct Child)'
          : actionPartner?.tier === 'FRANCHISE'
            ? 'Withdraw Payout (Franchise → ISP)'
            : 'Withdraw Upward (Return to Parent Wallet)';

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 14,
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Partner Wallets</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>
            Strict Cascade wallet ledger with full double-entry tracking.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Link href="/partners/franchises"><Button type="button" size="sm" variant="secondary">Franchises</Button></Link>
          <Link href="/partners/dealers"><Button type="button" size="sm" variant="secondary">Dealers</Button></Link>
          <Link href="/partners/sub-dealers"><Button type="button" size="sm" variant="secondary">Sub-Dealers</Button></Link>
        </div>
      </div>

      {/* Visual Strict Cascade Flow Banner */}
      <div className="isp-info-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong>Money Flow (Strict Cascade):</strong> ISP Cash/Loan/Promo →{' '}
          <strong>Franchise</strong> ({tenantCurrency} {sumMinor(franchises, 'availableBalanceMinor')}) ⇄{' '}
          <strong>Dealer</strong> ({tenantCurrency} {sumMinor(dealers, 'availableBalanceMinor')}) ⇄{' '}
          <strong>Sub-Dealer</strong> ({tenantCurrency} {sumMinor(subDealers, 'availableBalanceMinor')})
        </div>
        <span style={{ fontSize: 11 }}>
          Transfers go downward (parent → child). Withdrawals go upward (child → parent, or Franchise → ISP).
        </span>
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        <Card>
          <div className="isp-detail-label">Franchises Available</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(franchises, 'availableBalanceMinor')}
          </div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{franchises.length} franchise(s)</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Dealers Available</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(dealers, 'availableBalanceMinor')}
          </div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{dealers.length} dealer(s)</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Sub-Dealers Available</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(subDealers, 'availableBalanceMinor')}
          </div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{subDealers.length} sub-dealer(s)</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Pending (2h margin)</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(allPartners, 'pendingBalanceMinor')}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Held Balance</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(allPartners, 'heldBalanceMinor')}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Total IOU</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: sumMinor(allPartners, 'iouBalanceMinor') !== '0' ? 'var(--isp-danger)' : undefined }}>
            {tenantCurrency} {sumMinor(allPartners, 'iouBalanceMinor')}
          </div>
        </Card>
      </div>

      <Tabs
        activeId={mainTab}
        onChange={(id) => setMainTab(id as typeof mainTab)}
        items={[
          { id: 'wallets', label: `Wallets (${allPartners.length})` },
          { id: 'transactions', label: 'Recent Transactions' },
        ]}
      />

      {mainTab === 'wallets' ? (
        <>
          <Card>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
              <Input
                label="Search Partner"
                placeholder="Name or code…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Select
                label="Tier"
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as typeof tierFilter)}
                options={[
                  { value: 'ALL', label: 'All Tiers' },
                  { value: 'FRANCHISE', label: 'Franchises' },
                  { value: 'DEALER', label: 'Dealers' },
                  { value: 'SUB_DEALER', label: 'Sub-Dealers' },
                ]}
              />
              <Select
                label="Balance Filter"
                value={balanceFilter}
                onChange={(e) => setBalanceFilter(e.target.value as typeof balanceFilter)}
                options={[
                  { value: 'ALL', label: 'All Wallets' },
                  { value: 'NON_ZERO', label: 'Has Balance (> 0)' },
                  { value: 'ZERO', label: 'Zero Balance' },
                  { value: 'HAS_IOU', label: 'Has IOU' },
                ]}
              />
            </div>
          </Card>

          <div style={{ marginTop: 14 }}>
            {partnersQuery.isError ? (
              <ErrorState message="Could not load partner wallets." onRetry={() => void partnersQuery.refetch()} />
            ) : (
              <Table
                loading={partnersQuery.isLoading}
                rows={filtered}
                emptyText="No partner wallets match your filters."
                columns={[
                  {
                    key: 'name',
                    header: 'Partner',
                    render: (p) => {
                      const parent = p.parentPartnerId ? byId.get(p.parentPartnerId) : null;
                      return (
                        <div>
                          <Link href={`/partners/${p.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                            {p.name}
                          </Link>
                          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
                            {p.code}
                            {parent ? ` · Parent: ${parent.name}` : ' · Under ISP'}
                          </div>
                        </div>
                      );
                    },
                  },
                  {
                    key: 'tier',
                    header: 'Tier',
                    render: (p) => (
                      <Badge tone={p.tier === 'FRANCHISE' ? 'info' : p.tier === 'DEALER' ? 'warning' : 'neutral'}>
                        {tierLabel(p.tier)}
                      </Badge>
                    ),
                  },
                  {
                    key: 'avail',
                    header: 'Available',
                    render: (p) =>
                      p.wallet ? (
                        <strong>
                          {p.wallet.currency} {p.wallet.availableBalanceMinor}
                        </strong>
                      ) : (
                        '—'
                      ),
                  },
                  { key: 'pending', header: 'Pending (2h)', render: (p) => p.wallet?.pendingBalanceMinor ?? '0' },
                  { key: 'held', header: 'Held', render: (p) => p.wallet?.heldBalanceMinor ?? '0' },
                  { key: 'iou', header: 'IOU', render: (p) => p.wallet?.iouBalanceMinor ?? '0' },
                  {
                    key: 'actions',
                    header: 'Actions (Strict Cascade)',
                    render: (p) => (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {p.tier === 'FRANCHISE' && canTopup ? (
                          <Button type="button" size="sm" onClick={() => openAction(p, 'deposit')}>
                            Deposit
                          </Button>
                        ) : null}
                        {p.tier === 'FRANCHISE' && canAdjust ? (
                          <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'admin-credit')}>
                            Credit
                          </Button>
                        ) : null}
                        {p.tier !== 'SUB_DEALER' && canAdjust ? (
                          <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'transfer')}>
                            {p.tier === 'FRANCHISE' ? 'To Dealer' : 'To Sub-Dealer'}
                          </Button>
                        ) : null}
                        {canWithdraw ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => openAction(p, 'withdraw')}>
                            {p.tier === 'FRANCHISE' ? 'Payout' : 'Return Up'}
                          </Button>
                        ) : null}
                        <Button type="button" size="sm" variant="ghost" onClick={() => setStatementPartner(p)}>
                          Statement
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ maxWidth: 260 }}>
            <Select
              label="Filter by Transaction Type"
              value={txTypeFilter}
              onChange={(e) => setTxTypeFilter(e.target.value)}
              options={[
                { value: 'ALL', label: 'All Types' },
                { value: 'DEPOSIT', label: 'Deposits' },
                { value: 'TRANSFER', label: 'Transfers / Upward Returns' },
                { value: 'ADJUSTMENT', label: 'Credits & Payouts' },
                { value: 'ACTIVATION_DEBIT', label: 'Activation Debits' },
                { value: 'MARGIN_PENDING', label: 'Margin Pending (2h)' },
                { value: 'MARGIN_RELEASE', label: 'Margin Released' },
                { value: 'REVERSAL', label: 'Reversals' },
                { value: 'IOU_REPAYMENT', label: 'IOU Repayments' },
              ]}
            />
          </div>
          {txQuery.isError ? (
            <ErrorState message="Could not load wallet transactions." onRetry={() => void txQuery.refetch()} />
          ) : (
            <Table
              loading={txQuery.isLoading}
              rows={txQuery.data ?? []}
              emptyText="No wallet transactions recorded yet. Deposit funds into a Franchise wallet to get started."
              columns={[
                { key: 'time', header: 'Date', render: (r) => new Date(r.createdAt).toLocaleString() },
                {
                  key: 'partner',
                  header: 'Partner',
                  render: (r) =>
                    r.partnerId ? (
                      <Link href={`/partners/${r.partnerId}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                        {r.partnerName} ({r.partnerCode})
                      </Link>
                    ) : (
                      r.partnerName
                    ),
                },
                { key: 'type', header: 'Type', render: (r) => <Badge tone="info">{r.lineType}</Badge> },
                {
                  key: 'amt',
                  header: 'Amount',
                  render: (r) => (
                    <strong style={{ color: r.amountMinor.startsWith('-') ? 'var(--isp-danger)' : 'var(--isp-success)' }}>
                      {r.currency} {r.amountMinor}
                    </strong>
                  ),
                },
                { key: 'desc', header: 'Description', render: (r) => r.description ?? '—' },
              ]}
            />
          )}
        </div>
      )}

      {/* Wallet Action Modal */}
      <Modal
        open={Boolean(actionPartner && actionType)}
        title={`${actionTitle} — ${actionPartner?.name ?? ''}`}
        onClose={() => {
          setActionPartner(null);
          setActionType(null);
        }}
      >
        <form onSubmit={(e) => void handleActionSubmit(e)}>
          <div className="isp-info-box">
            Current Available:{' '}
            <strong>
              {actionPartner?.wallet?.currency ?? tenantCurrency}{' '}
              {actionPartner?.wallet?.availableBalanceMinor ?? '0'}
            </strong>
            {actionType === 'withdraw' && actionPartner && actionPartner.tier !== 'FRANCHISE' ? (
              <div>
                Will return upward to parent{' '}
                <strong>{actionPartner.parentPartnerId ? byId.get(actionPartner.parentPartnerId)?.name ?? 'Parent' : 'Parent'}</strong>.
              </div>
            ) : null}
          </div>
          {actionType === 'admin-credit' ? (
            <Select
              label="Credit Source (double-entry required)"
              value={creditKind}
              onChange={(e) => setCreditKind(e.target.value as 'PROMO' | 'LOAN')}
              options={[
                { value: 'LOAN', label: 'Loan Credit (Franchise owes ISP later)' },
                { value: 'PROMO', label: 'Promotional Credit (ISP expense / bonus)' },
              ]}
            />
          ) : null}
          {actionType === 'transfer' ? (
            <Select
              label="Direct Child Partner *"
              required
              value={transferToId}
              onChange={(e) => setTransferToId(e.target.value)}
              options={[
                { value: '', label: 'Select direct child…' },
                ...directChildren.map((x) => ({ value: x.id, label: `${x.name} (${tierLabel(x.tier)} · ${x.code})` })),
              ]}
            />
          ) : null}
          <Input
            label={`Amount (${actionPartner?.wallet?.currency ?? tenantCurrency} minor units) *`}
            type="number"
            min={1}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Input
            label="Description / Reference"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="Optional slip or note"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setActionPartner(null);
                setActionType(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Post Transaction
            </Button>
          </div>
        </form>
      </Modal>

      {/* Statement Modal */}
      <Modal
        open={Boolean(statementPartner)}
        wide
        title={`Wallet Statement — ${statementPartner?.name ?? ''}`}
        onClose={() => setStatementPartner(null)}
      >
        {statementQuery.isLoading ? (
          <LoadingState />
        ) : statementQuery.isError || !statementQuery.data ? (
          <ErrorState message="Could not load wallet statement." onRetry={() => void statementQuery.refetch()} />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="isp-info-box" style={{ marginBottom: 0 }}>
              Available: <strong>{statementQuery.data.wallet.currency} {statementQuery.data.wallet.availableBalanceMinor}</strong> ·
              Pending (2h): <strong>{statementQuery.data.wallet.pendingBalanceMinor}</strong> ·
              Held: <strong>{statementQuery.data.wallet.heldBalanceMinor}</strong> ·
              IOU: <strong>{statementQuery.data.wallet.iouBalanceMinor}</strong> ·
              IOU Cap:{' '}
              <strong>
                {statementQuery.data.wallet.iouCapMinor === '0' ? 'Uncapped' : statementQuery.data.wallet.iouCapMinor}
              </strong>
            </div>
            {(statementQuery.data.lines ?? []).length === 0 ? (
              <EmptyState message="No wallet transactions recorded yet." />
            ) : (
              <Table
                rows={statementQuery.data.lines}
                columns={[
                  { key: 'time', header: 'Date', render: (l) => new Date(l.createdAt).toLocaleString() },
                  { key: 'type', header: 'Type', render: (l) => <Badge tone="info">{l.lineType}</Badge> },
                  { key: 'amt', header: 'Amount (minor)', render: (l) => l.amountMinor },
                  { key: 'desc', header: 'Description', render: (l) => l.description ?? '—' },
                ]}
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export default function WalletsPage() {
  return (
    <AppShell>
      {(me) => (
        <WalletsContent
          canTopup={me.permissions.includes('partner.wallet.topup')}
          canAdjust={me.permissions.includes('partner.wallet.adjust')}
          canWithdraw={me.permissions.includes('partner.wallet.withdraw')}
        />
      )}
    </AppShell>
  );
}
