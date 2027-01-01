'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface PaymentRow {
  id: string;
  receiptNumber: string;
  method: string;
  amountMinor: string;
  currency: string;
  status: string;
  paymentDate: string;
  custody: { status: string } | null;
}

interface HandoverRow {
  id: string;
  receiptNumber: string;
  amountMinor: string;
  handedOverMinor: string;
  discrepancyMinor: string;
  currency: string;
  status: string;
}

function methodLabel(m: string) {
  if (m === 'CASH') return 'Cash';
  if (m === 'BANK_MANUAL') return 'Bank transfer';
  return m;
}

function custodyLabel(s?: string | null) {
  if (!s) return '—';
  if (s === 'PENDING_HANDOVER') return 'With staff';
  if (s === 'CONFIRMED') return 'Handed over';
  return s.replace(/_/g, ' ');
}

function PaymentsContent({ canConfirm }: { canConfirm: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { currency } = useTenantCurrency();
  const [tab, setTab] = React.useState('payments');

  const payQuery = useQuery({
    queryKey: ['payments'],
    queryFn: async () => (await api.get<{ data: PaymentRow[] }>('/payments')).data,
  });
  const hoQuery = useQuery({
    queryKey: ['payments', 'handovers'],
    enabled: tab === 'handovers',
    queryFn: async () => (await api.get<{ data: HandoverRow[] }>('/payments/handovers')).data,
  });

  const totalCollected = (payQuery.data ?? []).reduce((sum, p) => sum + bigIntOrZero(p.amountMinor), 0n);
  const pendingCashCount = (payQuery.data ?? []).filter((p) => p.custody?.status === 'PENDING_HANDOVER').length;

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0 }}>Payments</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
          Review customer payment receipts and confirm cash handed over by staff.
        </p>
      </div>

      <div className="isp-grid" style={{ marginBottom: 20 }}>
        <Card>
          <div className="isp-detail-label">Total collected</div>
          <div className="isp-kpi-value" style={{ color: 'var(--isp-success)' }}>
            {formatMinor(totalCollected, currency)}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Receipts</div>
          <div className="isp-kpi-value">{(payQuery.data ?? []).length.toLocaleString()}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Cash waiting handover</div>
          <div className="isp-kpi-value" style={{ color: pendingCashCount > 0 ? 'var(--isp-warning)' : undefined }}>
            {pendingCashCount}
          </div>
        </Card>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'payments', label: 'Receipts' },
          { id: 'handovers', label: 'Cash handovers' },
        ]}
      />

      {tab === 'payments' ? (
        payQuery.isError ? (
          <ErrorState message="Could not load payments." onRetry={() => void payQuery.refetch()} />
        ) : (
          <Table
            loading={payQuery.isLoading}
            rows={payQuery.data ?? []}
            emptyText="No payments recorded yet."
            columns={[
              { key: 'rcp', header: 'Receipt #', render: (p) => <strong>{p.receiptNumber}</strong> },
              { key: 'method', header: 'How paid', render: (p) => methodLabel(p.method) },
              {
                key: 'amt',
                header: 'Amount',
                render: (p) => (
                  <strong style={{ color: 'var(--isp-success)' }}>{formatMinor(p.amountMinor, p.currency)}</strong>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (p) => (
                  <Badge tone={p.status === 'SUCCEEDED' ? 'success' : 'neutral'}>
                    {p.status === 'SUCCEEDED' ? 'Paid' : p.status}
                  </Badge>
                ),
              },
              {
                key: 'custody',
                header: 'Cash status',
                render: (p) =>
                  p.custody?.status ? (
                    <Badge tone={p.custody.status === 'CONFIRMED' ? 'success' : 'warning'}>
                      {custodyLabel(p.custody.status)}
                    </Badge>
                  ) : (
                    '—'
                  ),
              },
              { key: 'date', header: 'Date', render: (p) => new Date(p.paymentDate).toLocaleDateString() },
            ]}
          />
        )
      ) : hoQuery.isError ? (
        <ErrorState message="Could not load cash handovers." onRetry={() => void hoQuery.refetch()} />
      ) : (
        <Table
          loading={hoQuery.isLoading}
          rows={hoQuery.data ?? []}
          emptyText="No cash handovers pending."
          columns={[
            { key: 'rcp', header: 'Receipt #', render: (h) => <strong>{h.receiptNumber}</strong> },
            { key: 'rec', header: 'Collected', render: (h) => formatMinor(h.amountMinor, h.currency) },
            { key: 'ho', header: 'Handed over', render: (h) => formatMinor(h.handedOverMinor, h.currency) },
            {
              key: 'disc',
              header: 'Difference',
              render: (h) => {
                const diff = bigIntOrZero(h.discrepancyMinor);
                return (
                  <strong style={{ color: diff !== 0n ? 'var(--isp-danger)' : 'var(--isp-muted)' }}>
                    {diff !== 0n ? formatMinor(diff, h.currency) : '—'}
                  </strong>
                );
              },
            },
            {
              key: 'status',
              header: 'Status',
              render: (h) => (
                <Badge tone={h.status === 'CONFIRMED' ? 'success' : 'warning'}>
                  {h.status === 'CONFIRMED' ? 'Confirmed' : 'Pending'}
                </Badge>
              ),
            },
            {
              key: 'act',
              header: '',
              render: (h) =>
                canConfirm && h.status === 'PENDING_HANDOVER' ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={async () => {
                      if (!window.confirm(`Confirm you received ${formatMinor(h.amountMinor, h.currency)}?`)) return;
                      try {
                        await api.post(`/payments/handovers/${h.id}/confirm`, {
                          handedOverMinor: h.amountMinor,
                        });
                        await qc.invalidateQueries({ queryKey: ['payments'] });
                        toast.push('Cash handover confirmed.', 'success');
                      } catch (err) {
                        toast.push(err instanceof Error ? err.message : 'Could not confirm handover.', 'error');
                      }
                    }}
                  >
                    Confirm received
                  </Button>
                ) : null,
            },
          ]}
        />
      )}
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <AppShell>
      {(me) => <PaymentsContent canConfirm={me.permissions.includes('billing.handover.confirm')} />}
    </AppShell>
  );
}
