'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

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

function PaymentsContent({ canConfirm }: { canConfirm: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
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

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.payments.title}</h1>
      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'payments', label: 'Payments & Receipts' },
          { id: 'handovers', label: 'Staff Cash Handovers' },
        ]}
      />
      {tab === 'payments' ? (
        <Table
          loading={payQuery.isLoading}
          rows={payQuery.data ?? []}
          emptyText="No payments recorded yet."
          columns={[
            { key: 'rcp', header: 'Receipt', render: (p) => <strong>{p.receiptNumber}</strong> },
            { key: 'method', header: 'Method', render: (p) => p.method },
            { key: 'amt', header: 'Amount (minor)', render: (p) => `${p.currency} ${p.amountMinor}` },
            { key: 'status', header: 'Status', render: (p) => <Badge tone="success">{p.status}</Badge> },
            { key: 'custody', header: 'Custody', render: (p) => p.custody?.status ?? '—' },
            { key: 'date', header: 'Date', render: (p) => p.paymentDate },
          ]}
        />
      ) : (
        <Table
          loading={hoQuery.isLoading}
          rows={hoQuery.data ?? []}
          emptyText="No cash handovers pending."
          columns={[
            { key: 'rcp', header: 'Receipt', render: (h) => <strong>{h.receiptNumber}</strong> },
            { key: 'rec', header: 'Recorded', render: (h) => `${h.currency} ${h.amountMinor}` },
            { key: 'ho', header: 'Handed Over', render: (h) => h.handedOverMinor },
            { key: 'disc', header: 'Discrepancy', render: (h) => h.discrepancyMinor },
            { key: 'status', header: 'Status', render: (h) => <Badge tone={h.status === 'CONFIRMED' ? 'success' : 'warning'}>{h.status}</Badge> },
            {
              key: 'act',
              header: '',
              render: (h) =>
                canConfirm && h.status === 'PENDING_HANDOVER' ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={async () => {
                      if (!window.confirm(`Confirm full cash handover of ${h.currency} ${h.amountMinor}?`)) return;
                      try {
                        await api.post(`/payments/handovers/${h.id}/confirm`, {
                          handedOverMinor: h.amountMinor,
                        });
                        await qc.invalidateQueries({ queryKey: ['payments', 'handovers'] });
                        toast.push('Cash handover confirmed.', 'success');
                      } catch (err) {
                        toast.push(err instanceof Error ? err.message : 'Confirmation blocked', 'error');
                      }
                    }}
                  >
                    Confirm Full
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
  return <AppShell>{(me) => <PaymentsContent canConfirm={me.permissions.includes('billing.handover.confirm')} />}</AppShell>;
}
