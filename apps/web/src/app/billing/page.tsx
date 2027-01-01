'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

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

function docTypeLabel(t: string) {
  if (t === 'INVOICE') return 'Bill';
  if (t === 'CREDIT_NOTE') return 'Credit Note';
  return t.replace(/_/g, ' ');
}

function billStatusMeta(status: string): { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' } {
  if (status === 'PAID') return { label: 'Paid', tone: 'success' };
  if (status === 'PARTIALLY_PAID') return { label: 'Partly paid', tone: 'warning' };
  if (status === 'ISSUED') return { label: 'Unpaid', tone: 'warning' };
  if (status === 'DRAFT') return { label: 'Draft', tone: 'neutral' };
  if (status === 'WRITTEN_OFF') return { label: 'Written off', tone: 'danger' };
  if (status === 'VOID') return { label: 'Cancelled', tone: 'neutral' };
  return { label: status, tone: 'info' };
}

function noticeStatusMeta(status: string): { label: string; tone: 'success' | 'warning' | 'neutral' | 'info' } {
  if (status === 'CONVERTED') return { label: 'Billed', tone: 'success' };
  if (status === 'VOIDED' || status === 'VOID') return { label: 'Cancelled', tone: 'neutral' };
  if (status === 'SENT' || status === 'NOTIFIED') return { label: 'Sent', tone: 'info' };
  return { label: 'Planned', tone: 'warning' };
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
  const { currency } = useTenantCurrency();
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
  const awaiting = bigIntOrZero(trio?.awaitingCollectionMinor);
  const profit = bigIntOrZero(trio?.profitMinor);

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0 }}>Bills</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
          Track customer bills, trust balances, credit notes, and upcoming renewal reminders.
        </p>
      </div>

      <div className="isp-grid" style={{ marginBottom: 20 }}>
        <Card>
          <div className="isp-detail-label">Collected cash</div>
          <div className="isp-kpi-value" style={{ color: 'var(--isp-success)' }}>
            {formatMinor(trio?.collectedMinor ?? '0', currency)}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Waiting to collect</div>
          <div className="isp-kpi-value" style={{ color: awaiting > 0n ? 'var(--isp-warning)' : undefined }}>
            {formatMinor(awaiting, currency)}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Net profit</div>
          <div className="isp-kpi-value" style={{ color: profit >= 0n ? 'var(--isp-text)' : 'var(--isp-danger)' }}>
            {formatMinor(profit, currency)}
          </div>
        </Card>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'invoices', label: 'Bills & credit notes' },
          { id: 'notices', label: 'Upcoming reminders' },
        ]}
      />

      {tab === 'invoices' ? (
        invQuery.isError ? (
          <ErrorState message="Could not load bills." onRetry={() => void invQuery.refetch()} />
        ) : (
          <Table
            loading={invQuery.isLoading}
            rows={invQuery.data ?? []}
            emptyText="No bills yet."
            columns={[
              { key: 'num', header: 'Bill #', render: (i) => <strong>{i.invoiceNumber}</strong> },
              {
                key: 'type',
                header: 'Type',
                render: (i) => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span>{docTypeLabel(i.docType)}</span>
                    {i.arising === 'TRUST_ACTIVATION' ? <Badge tone="info">Trust</Badge> : null}
                  </div>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (i) => {
                  const meta = billStatusMeta(i.status);
                  return <Badge tone={meta.tone}>{meta.label}</Badge>;
                },
              },
              { key: 'total', header: 'Total', render: (i) => formatMinor(i.totalAmountMinor, i.currency) },
              {
                key: 'out',
                header: 'Still owed',
                render: (i) => {
                  const out = bigIntOrZero(i.outstandingMinor);
                  return (
                    <strong style={{ color: out > 0n ? 'var(--isp-danger)' : 'var(--isp-muted)' }}>
                      {out > 0n ? formatMinor(out, i.currency) : '—'}
                    </strong>
                  );
                },
              },
              { key: 'due', header: 'Due date', render: (i) => new Date(i.dueDate).toLocaleDateString() },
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
                          toast.push('Bill sent.', 'success');
                        } catch (err) {
                          toast.push(err instanceof Error ? err.message : 'Could not send bill.', 'error');
                        }
                      }}
                    >
                      Send bill
                    </Button>
                  ) : null,
              },
            ]}
          />
        )
      ) : (
        <div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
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
                      `Created ${res.created} reminder(s), skipped ${res.skipped}.`,
                      'success',
                    );
                  } catch (err) {
                    toast.push(err instanceof Error ? err.message : 'Could not create reminders.', 'error');
                  }
                }}
              >
                Create upcoming reminders
              </Button>
            ) : null}
            {canVoid ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if (!window.confirm('Cancel all expired unpaid reminders?')) return;
                  try {
                    const res = (
                      await api.post<{ data: { voidedCount: number } }>('/billing/notices/void-sweep', {})
                    ).data;
                    await qc.invalidateQueries({ queryKey: ['billing', 'notices'] });
                    toast.push(`Cancelled ${res.voidedCount} expired reminder(s).`, 'info');
                  } catch (err) {
                    toast.push(err instanceof Error ? err.message : 'Could not cancel reminders.', 'error');
                  }
                }}
              >
                Clear expired reminders
              </Button>
            ) : null}
          </div>
          <Table
            loading={noticesQuery.isLoading}
            rows={noticesQuery.data ?? []}
            emptyText="No upcoming reminders yet."
            columns={[
              { key: 'period', header: 'Period', render: (n) => n.targetPeriodKey },
              { key: 'due', header: 'Due date', render: (n) => new Date(n.dueDate).toLocaleDateString() },
              { key: 'amt', header: 'Amount', render: (n) => formatMinor(n.suggestedAmountMinor, n.currency) },
              {
                key: 'status',
                header: 'Status',
                render: (n) => {
                  const meta = noticeStatusMeta(n.status);
                  return <Badge tone={meta.tone}>{meta.label}</Badge>;
                },
              },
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
