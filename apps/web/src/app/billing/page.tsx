'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface Trio {
  collectedMinor: string;
  awaitingCollectionMinor: string;
  profitMinor: string;
}

interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  docType: string;
  arising: string;
  status: string;
  totalAmountMinor: string;
  outstandingMinor: string;
  currency: string;
  dueDate: string;
}

interface NoticeRow {
  id: string;
  targetPeriodKey: string;
  dueDate: string;
  suggestedAmountMinor: string;
  currency: string;
  status: string;
}

function BillingContent({
  canCreate,
  canIssue,
  canVoid,
}: {
  canCreate: boolean;
  canIssue: boolean;
  canVoid: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState('invoices');

  const trioQuery = useQuery({
    queryKey: ['reports', 'trio'],
    queryFn: async () => (await api.get<{ data: Trio }>('/reports/dashboard-trio')).data,
  });
  const invQuery = useQuery({
    queryKey: ['billing', 'invoices'],
    queryFn: async () => (await api.get<{ data: InvoiceRow[] }>('/billing/invoices')).data,
  });
  const noticesQuery = useQuery({
    queryKey: ['billing', 'notices'],
    enabled: tab === 'notices',
    queryFn: async () => (await api.get<{ data: NoticeRow[] }>('/billing/notices')).data,
  });

  const trio = trioQuery.data;

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.billing.title}</h1>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 16 }}>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Collected (cash)</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{trio?.collectedMinor ?? '0'}</div>
        </Card>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Awaiting Collection</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{trio?.awaitingCollectionMinor ?? '0'}</div>
        </Card>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Profit (cash basis)</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{trio?.profitMinor ?? '0'}</div>
        </Card>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'invoices', label: 'Invoices & Credit Notes' },
          { id: 'notices', label: 'Renewal Notices (Pro Forma)' },
        ]}
      />

      {tab === 'invoices' ? (
        <Table
          loading={invQuery.isLoading}
          rows={invQuery.data ?? []}
          emptyText="No invoices yet."
          columns={[
            { key: 'num', header: 'Number', render: (i) => <strong>{i.invoiceNumber}</strong> },
            { key: 'type', header: 'Type', render: (i) => i.docType },
            { key: 'arising', header: 'Arising', render: (i) => i.arising },
            {
              key: 'status',
              header: 'Status',
              render: (i) => (
                <Badge tone={i.status === 'PAID' ? 'success' : i.status === 'WRITTEN_OFF' ? 'danger' : 'info'}>
                  {i.status}
                </Badge>
              ),
            },
            { key: 'total', header: 'Total (minor)', render: (i) => `${i.currency} ${i.totalAmountMinor}` },
            { key: 'out', header: 'Outstanding', render: (i) => i.outstandingMinor },
            { key: 'due', header: 'Due', render: (i) => i.dueDate },
            {
              key: 'act',
              header: '',
              render: (i) =>
                canIssue && i.status === 'DRAFT' ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.post(`/billing/invoices/${i.id}/issue`);
                        await qc.invalidateQueries({ queryKey: ['billing'] });
                        toast.push('Invoice issued and posted to ledger.', 'success');
                      } catch (err) {
                        toast.push(err instanceof Error ? err.message : 'Failed to issue invoice', 'error');
                      }
                    }}
                  >
                    Issue
                  </Button>
                ) : null,
            },
          ]}
        />
      ) : (
        <div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {canCreate ? (
              <Button
                type="button"
                size="sm"
                onClick={async () => {
                  try {
                    const res = (
                      await api.post<{ data: { created: number; skipped: number } }>('/billing/notices/generate', {})
                    ).data;
                    await qc.invalidateQueries({ queryKey: ['billing', 'notices'] });
                    toast.push(
                      `Notices generated: ${res.created} created, ${res.skipped} skipped (zero ledger impact).`,
                      'success',
                    );
                  } catch (err) {
                    toast.push(err instanceof Error ? err.message : 'Notice generation failed', 'error');
                  }
                }}
              >
                Generate Day-7 Notices
              </Button>
            ) : null}
            {canVoid ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if (!window.confirm('Void all eligible expired pro-forma renewal notices?')) return;
                  try {
                    const res = (
                      await api.post<{ data: { voidedCount: number } }>('/billing/notices/void-sweep', {})
                    ).data;
                    await qc.invalidateQueries({ queryKey: ['billing', 'notices'] });
                    toast.push(`Void sweep completed: ${res.voidedCount} notice(s) voided.`, 'info');
                  } catch (err) {
                    toast.push(err instanceof Error ? err.message : 'Void sweep failed', 'error');
                  }
                }}
              >
                Month-End Void Sweep
              </Button>
            ) : null}
          </div>
          <Table
            loading={noticesQuery.isLoading}
            rows={noticesQuery.data ?? []}
            emptyText="No pro-forma renewal notices yet."
            columns={[
              { key: 'period', header: 'Target Period', render: (n) => n.targetPeriodKey },
              { key: 'due', header: 'Due Date', render: (n) => n.dueDate },
              { key: 'amt', header: 'Suggested (minor)', render: (n) => `${n.currency} ${n.suggestedAmountMinor}` },
              { key: 'status', header: 'Status', render: (n) => <Badge tone="info">{n.status}</Badge> },
            ]}
          />
        </div>
      )}
    </div>
  );
}

export default function BillingPage() {
  return (
    <AppShell>
      {(me) => (
        <BillingContent
          canCreate={me.permissions.includes('billing.invoice.create')}
          canIssue={me.permissions.includes('billing.invoice.issue')}
          canVoid={me.permissions.includes('billing.invoice.void')}
        />
      )}
    </AppShell>
  );
}
