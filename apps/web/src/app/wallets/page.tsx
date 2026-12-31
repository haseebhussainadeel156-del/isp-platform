'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor, parseMoneyToMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

type PartnerTier = 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';

interface PartnerWallet {
  id: string;
  currency: string;
  availableBalanceMinor: string;
  pendingBalanceMinor: string;
  heldBalanceMinor: string;
  iouBalanceMinor: string;
  iouCapMinor?: string;
  loanBalanceMinor?: string;
}

interface PartnerRow {
  id: string;
  name: string;
  code: string;
  tier: PartnerTier;
  parentPartnerId: string | null;
  status: string;
  wallet: PartnerWallet | null;
}

interface WalletTxRow {
  id: string;
  walletId: string;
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

type WalletActionType =
  | 'deposit'
  | 'transfer'
  | 'withdraw'
  | 'hold'
  | 'release-hold'
  | 'admin-credit'
  | 'repay-loan';

const TX_TYPE_META: Record<string, { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  DEPOSIT: { label: 'Cash Added', tone: 'success' },
  TRANSFER: { label: 'Sent / Received', tone: 'neutral' },
  WITHDRAWAL: { label: 'Paid Out', tone: 'warning' },
  RETURN_TO_PARENT: { label: 'Returned to Parent', tone: 'neutral' },
  LOAN: { label: 'Loan Given', tone: 'warning' },
  PROMO: { label: 'Bonus Credit', tone: 'success' },
  LOAN_REPAYMENT: { label: 'Loan Repaid', tone: 'success' },
  IOU_CHARGE: { label: 'Reversal Charge', tone: 'danger' },
  IOU_REPAYMENT: { label: 'Owed Repaid', tone: 'success' },
  HOLD: { label: 'Put on Hold', tone: 'warning' },
  RELEASE: { label: 'Released', tone: 'success' },
  MARGIN_CREDIT: { label: 'Commission', tone: 'success' },
  WHOLESALE_DEBIT: { label: 'Activation Charge', tone: 'neutral' },
  REVERSAL: { label: 'Refund / Reversal', tone: 'danger' },
  ADJUSTMENT: { label: 'Manual Change', tone: 'neutral' },
};

function friendlyTier(tier: string) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  if (tier === 'SUB_DEALER') return 'Sub-Dealer';
  return tier;
}

function actionTitle(type: WalletActionType, partnerName: string) {
  switch (type) {
    case 'deposit':
      return `Add Cash to ${partnerName}`;
    case 'transfer':
      return `Send Money from ${partnerName}`;
    case 'withdraw':
      return `Withdraw from ${partnerName}`;
    case 'hold':
      return `Hold Money — ${partnerName}`;
    case 'release-hold':
      return `Release Held Money — ${partnerName}`;
    case 'admin-credit':
      return `Add Loan or Bonus — ${partnerName}`;
    case 'repay-loan':
      return `Repay Loan — ${partnerName}`;
  }
}

function actionHint(type: WalletActionType, partner: PartnerRow): string {
  if (type === 'deposit') {
    const iou = bigIntOrZero(partner.wallet?.iouBalanceMinor);
    if (iou > 0n) {
      return `Cash is added to this wallet right away. ${formatMinor(iou, partner.wallet?.currency)} owed back will be cleared first automatically. Loans are not taken automatically.`;
    }
    return 'Cash is added to the Ready to Use balance right away. Loans are only repaid when you choose to repay them.';
  }
  if (type === 'transfer') {
    return 'You can only send money down one level to a direct child (Franchise → Dealer, Dealer → Sub-Dealer).';
  }
  if (type === 'withdraw') {
    const loan = bigIntOrZero(partner.wallet?.loanBalanceMinor);
    const iou = bigIntOrZero(partner.wallet?.iouBalanceMinor);
    if (iou > 0n) {
      return 'Withdrawals are paused until the amount owed back is cleared.';
    }
    if (loan > 0n) {
      return `You can withdraw any extra amount above the Loan Balance (${formatMinor(loan, partner.wallet?.currency)}).`;
    }
    return partner.tier === 'FRANCHISE'
      ? 'This records a payout from the company to this Franchise.'
      : 'This sends money back up to the parent wallet.';
  }
  if (type === 'hold') {
    return 'Temporarily set money aside so it cannot be spent or withdrawn until you release it.';
  }
  if (type === 'release-hold') {
    return 'Move held money back into Ready to Use.';
  }
  if (type === 'admin-credit') {
    return 'A Loan is tagged so both sides can see it and blocks withdrawing below the loan amount. A Bonus Credit is free credit with no repayment.';
  }
  return 'Use Ready to Use money to pay back part or all of the Loan Balance.';
}

function actionSubmitLabel(type: WalletActionType) {
  switch (type) {
    case 'deposit':
      return 'Add Cash';
    case 'transfer':
      return 'Send Money';
    case 'withdraw':
      return 'Confirm Withdraw';
    case 'hold':
      return 'Put on Hold';
    case 'release-hold':
      return 'Release Money';
    case 'admin-credit':
      return 'Add Credit';
    case 'repay-loan':
      return 'Repay Loan';
  }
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
  const tenantCurrency = useTenantCurrency();

  const [tab, setTab] = React.useState('wallets');
  const [search, setSearch] = React.useState('');
  const [tierFilter, setTierFilter] = React.useState('');
  const [txPartnerFilter, setTxPartnerFilter] = React.useState('');
  const [txTypeFilter, setTxTypeFilter] = React.useState('');
  const [releasingPending, setReleasingPending] = React.useState(false);

  const [modalAction, setModalAction] = React.useState<{ partner: PartnerRow; type: WalletActionType } | null>(null);
  const [amountInput, setAmountInput] = React.useState('');
  const [descInput, setDescInput] = React.useState('');
  const [transferToId, setTransferToId] = React.useState('');
  const [creditKind, setCreditKind] = React.useState<'LOAN' | 'PROMO'>('LOAN');
  const [busy, setBusy] = React.useState(false);

  const partnersQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: PartnerRow[] }>('/partners')).data,
  });

  const txQuery = useQuery({
    queryKey: ['wallets', 'transactions', txPartnerFilter, txTypeFilter],
    enabled: tab === 'history',
    queryFn: async () => {
      const params = new URLSearchParams();
      if (txPartnerFilter) params.set('partnerId', txPartnerFilter);
      if (txTypeFilter) params.set('lineType', txTypeFilter);
      params.set('limit', '150');
      return (await api.get<{ data: WalletTxRow[] }>(`/wallets/transactions?${params.toString()}`)).data;
    },
  });

  const allPartners = React.useMemo(() => partnersQuery.data ?? [], [partnersQuery.data]);

  const filteredPartners = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return allPartners.filter((p) => {
      if (tierFilter && p.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        friendlyTier(p.tier).toLowerCase().includes(q)
      );
    });
  }, [allPartners, search, tierFilter]);

  const totals = React.useMemo(() => {
    let available = 0n;
    let pending = 0n;
    let held = 0n;
    let iou = 0n;
    let loan = 0n;
    for (const p of allPartners) {
      if (!p.wallet) continue;
      available += bigIntOrZero(p.wallet.availableBalanceMinor);
      pending += bigIntOrZero(p.wallet.pendingBalanceMinor);
      held += bigIntOrZero(p.wallet.heldBalanceMinor);
      iou += bigIntOrZero(p.wallet.iouBalanceMinor);
      loan += bigIntOrZero(p.wallet.loanBalanceMinor);
    }
    return { available, pending, held, iou, loan };
  }, [allPartners]);

  function openAction(partner: PartnerRow, type: WalletActionType) {
    setModalAction({ partner, type });
    setAmountInput('');
    setDescInput('');
    setTransferToId('');
    setCreditKind('LOAN');
  }

  async function refreshAll() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['partners'] }),
      qc.invalidateQueries({ queryKey: ['wallets', 'transactions'] }),
    ]);
  }

  async function handleReleasePending() {
    setReleasingPending(true);
    try {
      const res = await api.post<{ data: { releasedCount: number; releasedAmountMinor: string } }>(
        '/wallets/release-pending',
        {},
      );
      await refreshAll();
      if (res.data.releasedCount === 0) {
        toast.push('No commissions are ready to release right now.', 'success');
      } else {
        toast.push(
          `Released ${res.data.releasedCount} commission(s) totaling ${formatMinor(res.data.releasedAmountMinor, tenantCurrency)}.`,
          'success',
        );
      }
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not release commissions.', 'error');
    } finally {
      setReleasingPending(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!modalAction) return;
    const minor = parseMoneyToMinor(amountInput);
    if (!minor) {
      toast.push('Please enter a valid amount (for example 100 or 50.25).', 'error');
      return;
    }

    const { partner, type } = modalAction;
    if (type === 'transfer' && !transferToId) {
      toast.push('Please choose who should receive the money.', 'error');
      return;
    }

    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        amountMinor: minor,
        idempotencyKey: `${type}:${partner.id}:${Date.now()}`,
        description: descInput.trim() || undefined,
      };
      if (type === 'transfer') body.toPartnerId = transferToId;
      if (type === 'admin-credit') body.creditKind = creditKind;

      await api.post(`/wallets/${partner.id}/${type}`, body);
      setModalAction(null);
      await refreshAll();
      toast.push('Wallet updated successfully.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update wallet.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const directChildren = modalAction
    ? allPartners.filter((p) => p.parentPartnerId === modalAction.partner.id)
    : [];

  const modalWallet = modalAction?.partner.wallet ?? null;
  const modalCurrency = modalWallet?.currency ?? tenantCurrency;
  const modalAvailable = bigIntOrZero(modalWallet?.availableBalanceMinor);
  const modalPending = bigIntOrZero(modalWallet?.pendingBalanceMinor);
  const modalHeld = bigIntOrZero(modalWallet?.heldBalanceMinor);
  const modalIou = bigIntOrZero(modalWallet?.iouBalanceMinor);
  const modalLoan = bigIntOrZero(modalWallet?.loanBalanceMinor);
  const modalWithdrawable = modalIou > 0n ? 0n : modalAvailable > modalLoan ? modalAvailable - modalLoan : 0n;

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Wallets</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-text-muted)' }}>
            See balances, add or send money, manage loans and holds, and check wallet history.
          </p>
        </div>
        {canAdjust && totals.pending > 0n ? (
          <Button type="button" variant="secondary" disabled={releasingPending} onClick={() => void handleReleasePending()}>
            {releasingPending ? 'Releasing…' : 'Release Ready Commissions'}
          </Button>
        ) : null}
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        <Card>
          <div className="isp-detail-label">Ready to Use</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: 'var(--isp-success)' }}>
            {formatMinor(totals.available, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-text-muted)', marginTop: 2 }}>Available across all wallets</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Pending (2 hrs)</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {formatMinor(totals.pending, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-text-muted)', marginTop: 2 }}>Commissions waiting to unlock</div>
        </Card>
        <Card>
          <div className="isp-detail-label">On Hold</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {formatMinor(totals.held, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-text-muted)', marginTop: 2 }}>Temporarily set aside</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Owed Back</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: totals.iou > 0n ? 'var(--isp-danger)' : undefined }}>
            {formatMinor(totals.iou, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-text-muted)', marginTop: 2 }}>Auto-cleared on next deposit</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Loan Balance</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: totals.loan > 0n ? 'var(--isp-warning, #b45309)' : undefined }}>
            {formatMinor(totals.loan, tenantCurrency)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--isp-text-muted)', marginTop: 2 }}>Tagged for visibility</div>
        </Card>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'wallets', label: `All Wallets (${allPartners.length})` },
          { id: 'history', label: 'History' },
        ]}
      />

      {tab === 'wallets' ? (
        <Card>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'flex-end' }}>
            <div style={{ minWidth: 220, flex: '1 1 240px' }}>
              <Input
                label="Search Partner"
                placeholder="Type a name or code…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div style={{ minWidth: 180 }}>
              <Select
                label="Type"
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value)}
                options={[
                  { value: '', label: 'All types' },
                  { value: 'FRANCHISE', label: 'Franchises' },
                  { value: 'DEALER', label: 'Dealers' },
                  { value: 'SUB_DEALER', label: 'Sub-Dealers' },
                ]}
              />
            </div>
          </div>

          {partnersQuery.isError ? (
            <ErrorState
              message={partnersQuery.error instanceof Error ? partnersQuery.error.message : 'Could not load wallets.'}
              onRetry={() => void partnersQuery.refetch()}
            />
          ) : (
            <Table
              loading={partnersQuery.isLoading}
              rows={filteredPartners}
              emptyText="No partner wallets found."
              columns={[
                {
                  key: 'partner',
                  header: 'Partner',
                  render: (p) => (
                    <div>
                      <Link href={`/partners/${p.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                        {p.name}
                      </Link>
                      <div style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>
                        {friendlyTier(p.tier)} · {p.code}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'available',
                  header: 'Ready to Use',
                  render: (p) =>
                    p.wallet ? (
                      <strong style={{ color: 'var(--isp-success)' }}>
                        {formatMinor(p.wallet.availableBalanceMinor, p.wallet.currency)}
                      </strong>
                    ) : (
                      '—'
                    ),
                },
                {
                  key: 'pending',
                  header: 'Pending',
                  render: (p) => {
                    if (!p.wallet) return '—';
                    const v = bigIntOrZero(p.wallet.pendingBalanceMinor);
                    return v > 0n ? <span>{formatMinor(v, p.wallet.currency)}</span> : <span style={{ color: 'var(--isp-text-muted)' }}>—</span>;
                  },
                },
                {
                  key: 'held',
                  header: 'On Hold',
                  render: (p) => {
                    if (!p.wallet) return '—';
                    const v = bigIntOrZero(p.wallet.heldBalanceMinor);
                    return v > 0n ? <Badge tone="warning">{formatMinor(v, p.wallet.currency)}</Badge> : <span style={{ color: 'var(--isp-text-muted)' }}>—</span>;
                  },
                },
                {
                  key: 'owed',
                  header: 'Owed / Loan',
                  render: (p) => {
                    if (!p.wallet) return '—';
                    const iou = bigIntOrZero(p.wallet.iouBalanceMinor);
                    const loan = bigIntOrZero(p.wallet.loanBalanceMinor);
                    if (iou === 0n && loan === 0n) return <span style={{ color: 'var(--isp-text-muted)' }}>—</span>;
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        {iou > 0n ? <Badge tone="danger">Owed: {formatMinor(iou, p.wallet.currency)}</Badge> : null}
                        {loan > 0n ? <Badge tone="warning">Loan: {formatMinor(loan, p.wallet.currency)}</Badge> : null}
                      </div>
                    );
                  },
                },
                {
                  key: 'withdrawable',
                  header: 'Can Withdraw',
                  render: (p) => {
                    if (!p.wallet) return '—';
                    const avail = bigIntOrZero(p.wallet.availableBalanceMinor);
                    const iou = bigIntOrZero(p.wallet.iouBalanceMinor);
                    const loan = bigIntOrZero(p.wallet.loanBalanceMinor);
                    const max = iou > 0n ? 0n : avail > loan ? avail - loan : 0n;
                    return <span>{formatMinor(max, p.wallet.currency)}</span>;
                  },
                },
                {
                  key: 'actions',
                  header: 'Actions',
                  render: (p) => {
                    if (!p.wallet) return null;
                    const hasChildTier = p.tier !== 'SUB_DEALER';
                    const hasHeld = bigIntOrZero(p.wallet.heldBalanceMinor) > 0n;
                    const hasLoan = bigIntOrZero(p.wallet.loanBalanceMinor) > 0n;
                    return (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {p.tier === 'FRANCHISE' && canTopup ? (
                          <Button type="button" size="sm" onClick={() => openAction(p, 'deposit')}>
                            Add Cash
                          </Button>
                        ) : null}
                        {hasChildTier && canAdjust ? (
                          <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'transfer')}>
                            Send
                          </Button>
                        ) : null}
                        {canWithdraw ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => openAction(p, 'withdraw')}>
                            Withdraw
                          </Button>
                        ) : null}
                        {p.tier === 'FRANCHISE' && canAdjust ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => openAction(p, 'admin-credit')}>
                            Loan / Bonus
                          </Button>
                        ) : null}
                        {hasLoan && canAdjust ? (
                          <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'repay-loan')}>
                            Repay Loan
                          </Button>
                        ) : null}
                        {canAdjust ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => openAction(p, 'hold')}>
                            Hold
                          </Button>
                        ) : null}
                        {hasHeld && canAdjust ? (
                          <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'release-hold')}>
                            Release
                          </Button>
                        ) : null}
                      </div>
                    );
                  },
                },
              ]}
            />
          )}
        </Card>
      ) : (
        <Card>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'flex-end' }}>
            <div style={{ minWidth: 220, flex: '1 1 240px' }}>
              <Select
                label="Partner"
                value={txPartnerFilter}
                onChange={(e) => setTxPartnerFilter(e.target.value)}
                options={[
                  { value: '', label: 'All partners' },
                  ...allPartners.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${friendlyTier(p.tier)})`,
                  })),
                ]}
              />
            </div>
            <div style={{ minWidth: 220 }}>
              <Select
                label="What Happened"
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value)}
                options={[
                  { value: '', label: 'All activity' },
                  ...Object.entries(TX_TYPE_META).map(([value, meta]) => ({
                    value,
                    label: meta.label,
                  })),
                ]}
              />
            </div>
          </div>

          {txQuery.isError ? (
            <ErrorState
              message={txQuery.error instanceof Error ? txQuery.error.message : 'Could not load wallet history.'}
              onRetry={() => void txQuery.refetch()}
            />
          ) : (
            <Table
              loading={txQuery.isLoading}
              rows={txQuery.data ?? []}
              emptyText="No wallet activity yet."
              columns={[
                {
                  key: 'date',
                  header: 'Date',
                  render: (tx) => (
                    <span style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                      {new Date(tx.createdAt).toLocaleString()}
                    </span>
                  ),
                },
                {
                  key: 'partner',
                  header: 'Partner',
                  render: (tx) => (
                    <div>
                      <strong>{tx.partnerName}</strong>
                      <div style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>
                        {friendlyTier(tx.partnerTier)}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'type',
                  header: 'Activity',
                  render: (tx) => {
                    const meta = TX_TYPE_META[tx.lineType] ?? { label: tx.lineType, tone: 'neutral' as const };
                    return <Badge tone={meta.tone}>{meta.label}</Badge>;
                  },
                },
                {
                  key: 'amount',
                  header: 'Amount',
                  render: (tx) => {
                    const amt = bigIntOrZero(tx.amountMinor);
                    const isNeg = amt < 0n;
                    return (
                      <strong style={{ color: isNeg ? 'var(--isp-danger)' : 'var(--isp-success)', whiteSpace: 'nowrap' }}>
                        {isNeg ? '' : '+'}
                        {formatMinor(amt, tx.currency)}
                      </strong>
                    );
                  },
                },
                {
                  key: 'note',
                  header: 'Note',
                  render: (tx) => <span style={{ fontSize: 13 }}>{tx.description ?? '—'}</span>,
                },
              ]}
            />
          )}
        </Card>
      )}

      <Modal
        open={Boolean(modalAction)}
        title={modalAction ? actionTitle(modalAction.type, modalAction.partner.name) : ''}
        onClose={() => setModalAction(null)}
      >
        {modalAction ? (
          <form onSubmit={(e) => void handleSubmit(e)}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 8,
                padding: 12,
                borderRadius: 8,
                background: 'var(--isp-bg-subtle, rgba(0,0,0,0.03))',
                marginBottom: 12,
                fontSize: 12,
              }}
            >
              <div>
                <div style={{ color: 'var(--isp-text-muted)' }}>Ready to Use</div>
                <strong style={{ color: 'var(--isp-success)' }}>{formatMinor(modalAvailable, modalCurrency)}</strong>
              </div>
              <div>
                <div style={{ color: 'var(--isp-text-muted)' }}>Pending (2 hrs)</div>
                <strong>{formatMinor(modalPending, modalCurrency)}</strong>
              </div>
              <div>
                <div style={{ color: 'var(--isp-text-muted)' }}>On Hold</div>
                <strong>{formatMinor(modalHeld, modalCurrency)}</strong>
              </div>
              <div>
                <div style={{ color: 'var(--isp-text-muted)' }}>Owed Back</div>
                <strong style={{ color: modalIou > 0n ? 'var(--isp-danger)' : undefined }}>
                  {formatMinor(modalIou, modalCurrency)}
                </strong>
              </div>
              <div>
                <div style={{ color: 'var(--isp-text-muted)' }}>Loan Balance</div>
                <strong>{formatMinor(modalLoan, modalCurrency)}</strong>
              </div>
              <div>
                <div style={{ color: 'var(--isp-text-muted)' }}>Can Withdraw</div>
                <strong>{formatMinor(modalWithdrawable, modalCurrency)}</strong>
              </div>
            </div>

            <div className="isp-info-box" style={{ marginBottom: 12 }}>
              {actionHint(modalAction.type, modalAction.partner)}
            </div>

            {modalAction.type === 'admin-credit' ? (
              <Select
                label="Type *"
                value={creditKind}
                onChange={(e) => setCreditKind(e.target.value as 'LOAN' | 'PROMO')}
                options={[
                  { value: 'LOAN', label: 'Loan (tagged, blocks withdrawing below loan)' },
                  { value: 'PROMO', label: 'Bonus Credit (free credit, no repayment)' },
                ]}
              />
            ) : null}

            {modalAction.type === 'transfer' ? (
              <Select
                label="Send To *"
                required
                value={transferToId}
                onChange={(e) => setTransferToId(e.target.value)}
                options={[
                  { value: '', label: 'Select a partner…' },
                  ...directChildren.map((c) => ({
                    value: c.id,
                    label: `${c.name} (${friendlyTier(c.tier)} · ${c.code})`,
                  })),
                ]}
              />
            ) : null}

            <Input
              label={`Amount (${modalCurrency}) *`}
              type="text"
              inputMode="decimal"
              placeholder="e.g. 100 or 50.25"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
            />

            <Input
              label="Note (optional)"
              placeholder="e.g. Cash collected on Monday"
              value={descInput}
              onChange={(e) => setDescInput(e.target.value)}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <Button type="button" variant="ghost" onClick={() => setModalAction(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : actionSubmitLabel(modalAction.type)}
              </Button>
            </div>
          </form>
        ) : null}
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
