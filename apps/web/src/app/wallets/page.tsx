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

function tierLabel(tier: string) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  if (tier === 'SUB_DEALER') return 'Sub-Dealer';
  return tier;
}

function sumMinor(rows: PartnerWalletRow[], key: 'availableBalanceMinor' | 'pendingBalanceMinor' | 'heldBalanceMinor' | 'iouBalanceMinor'): string {
  let total = 0n;
  for (const r of rows) {
    if (!r.wallet) continue;
    try {
      total += BigInt(r.wallet[key] ?? '0');
    } catch {
      // ignore invalid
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

  const [tierFilter, setTierFilter] = React.useState<'ALL' | 'FRANCHISE' | 'DEALER' | 'SUB_DEALER'>('ALL');
  const [search, setSearch] = React.useState('');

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

  const statementQuery = useQuery({
    queryKey: ['partners', 'wallet', statementPartner?.id],
    enabled: Boolean(statementPartner),
    queryFn: async () =>
      (await api.get<{ data: WalletStatementPayload }>(`/partners/${statementPartner!.id}/wallet`)).data,
  });

  const allPartners = partnersQuery.data ?? [];
  const filtered = allPartners.filter((p) => {
    if (tierFilter !== 'ALL' && p.tier !== tierFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
    }
    return true;
  });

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
      toast.push('Wallet transaction posted.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Wallet transaction failed', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  const actionTitle =
    actionType === 'deposit'
      ? 'Deposit Funds'
      : actionType === 'admin-credit'
        ? 'Admin Credit (Promo / Loan)'
        : actionType === 'transfer'
          ? 'Transfer to Another Partner'
          : 'Withdraw Funds';

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Partner Wallets</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>
            Manage deposits, credits, transfers, withdrawals, and statements for all Franchises, Dealers, and Sub-Dealers.
          </p>
        </div>
        <Link href="/partners">
          <Button type="button" size="sm" variant="secondary">
            Manage Partners
          </Button>
        </Link>
      </div>

      <div className="isp-grid" style={{ marginBottom: 16 }}>
        <Card>
          <div className="isp-detail-label">Total Available</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(allPartners, 'availableBalanceMinor')}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Pending (2h margin rule)</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(allPartners, 'pendingBalanceMinor')}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Held</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(allPartners, 'heldBalanceMinor')}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Total IOU</div>
          <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
            {tenantCurrency} {sumMinor(allPartners, 'iouBalanceMinor')}
          </div>
        </Card>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'end', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <Tabs
          activeId={tierFilter}
          onChange={(id) => setTierFilter(id as typeof tierFilter)}
          items={[
            { id: 'ALL', label: `All (${allPartners.length})` },
            { id: 'FRANCHISE', label: 'Franchises' },
            { id: 'DEALER', label: 'Dealers' },
            { id: 'SUB_DEALER', label: 'Sub-Dealers' },
          ]}
        />
        <div style={{ minWidth: 240 }}>
          <Input
            label="Search partner"
            placeholder="Name or code…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {partnersQuery.isError ? (
        <ErrorState message="Could not load partner wallets." onRetry={() => void partnersQuery.refetch()} />
      ) : (
        <Table
          loading={partnersQuery.isLoading}
          rows={filtered}
          emptyText="No partner wallets found."
          columns={[
            {
              key: 'name',
              header: 'Partner',
              render: (p) => (
                <div>
                  <Link href={`/partners/${p.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                    {p.name}
                  </Link>
                  <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{p.code}</div>
                </div>
              ),
            },
            {
              key: 'tier',
              header: 'Tier',
              render: (p) => <Badge tone={p.tier === 'FRANCHISE' ? 'info' : p.tier === 'DEALER' ? 'warning' : 'neutral'}>{tierLabel(p.tier)}</Badge>,
            },
            {
              key: 'avail',
              header: 'Available',
              render: (p) => (p.wallet ? <strong>{p.wallet.currency} {p.wallet.availableBalanceMinor}</strong> : '—'),
            },
            {
              key: 'pending',
              header: 'Pending (2h)',
              render: (p) => (p.wallet ? `${p.wallet.pendingBalanceMinor}` : '—'),
            },
            {
              key: 'held',
              header: 'Held',
              render: (p) => (p.wallet ? `${p.wallet.heldBalanceMinor}` : '—'),
            },
            {
              key: 'iou',
              header: 'IOU',
              render: (p) => (p.wallet ? `${p.wallet.iouBalanceMinor}` : '—'),
            },
            {
              key: 'actions',
              header: 'Actions',
              render: (p) => (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {canTopup ? (
                    <Button type="button" size="sm" onClick={() => openAction(p, 'deposit')}>
                      Deposit
                    </Button>
                  ) : null}
                  {canAdjust ? (
                    <>
                      <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'admin-credit')}>
                        Credit
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'transfer')}>
                        Transfer
                      </Button>
                    </>
                  ) : null}
                  {canWithdraw ? (
                    <Button type="button" size="sm" variant="secondary" onClick={() => openAction(p, 'withdraw')}>
                      Withdraw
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
          </div>
          {actionType === 'admin-credit' ? (
            <Select
              label="Credit Type"
              value={creditKind}
              onChange={(e) => setCreditKind(e.target.value as 'PROMO' | 'LOAN')}
              options={[
                { value: 'PROMO', label: 'Promotional Credit (Expense)' },
                { value: 'LOAN', label: 'Loan Credit (Receivable)' },
              ]}
            />
          ) : null}
          {actionType === 'transfer' ? (
            <Select
              label="Destination Partner *"
              required
              value={transferToId}
              onChange={(e) => setTransferToId(e.target.value)}
              options={[
                { value: '', label: 'Select partner…' },
                ...allPartners
                  .filter((x) => x.id !== actionPartner?.id)
                  .map((x) => ({ value: x.id, label: `${x.name} (${tierLabel(x.tier)} · ${x.code})` })),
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
