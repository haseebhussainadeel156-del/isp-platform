'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface TrialRow {
  id: string;
  code: string;
  name: string;
  accountType: string;
  debitMinor: string;
  creditMinor: string;
}

interface JournalRow {
  id: string;
  entryNumber: string;
  postingDate: string;
  sourceType: string;
  description: string;
  currency: string;
}

interface ExceptionRow {
  id: string;
  checkType: string;
  resourceType: string;
  differenceMinor: string;
  status: string;
}

function LedgerContent({ canReadReports }: { canReadReports: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState(canReadReports ? 'tb' : 'journals');

  const tbQuery = useQuery({
    queryKey: ['reports', 'tb'],
    enabled: canReadReports && tab === 'tb',
    queryFn: async () =>
      (
        await api.get<{
          data: { balanced: boolean; totalDebitMinor: string; totalCreditMinor: string; rows: TrialRow[] };
        }>('/reports/trial-balance')
      ).data,
  });
  const jrnQuery = useQuery({
    queryKey: ['ledger', 'journals'],
    enabled: tab === 'journals',
    queryFn: async () => (await api.get<{ data: JournalRow[] }>('/ledger/journals')).data,
  });
  const exQuery = useQuery({
    queryKey: ['reconciliation', 'exceptions'],
    enabled: canReadReports && tab === 'recon',
    queryFn: async () => (await api.get<{ data: ExceptionRow[] }>('/reconciliation/exceptions')).data,
  });

  const tabs = [
    ...(canReadReports ? [{ id: 'tb', label: 'Trial Balance' }] : []),
    { id: 'journals', label: 'Journal Entries' },
    ...(canReadReports ? [{ id: 'recon', label: 'Reconciliation' }] : []),
  ];

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.ledger.title}</h1>
      <Tabs activeId={tab} onChange={setTab} items={tabs} />
      {tab === 'tb' ? (
        <Card>
          <div style={{ marginBottom: 10, fontSize: 13 }}>
            Status:{' '}
            <Badge tone={tbQuery.data?.balanced ? 'success' : 'danger'}>
              {tbQuery.data?.balanced ? 'BALANCED' : 'UNBALANCED'}
            </Badge>{' '}
            · Debits: <strong>{tbQuery.data?.totalDebitMinor ?? '0'}</strong> · Credits:{' '}
            <strong>{tbQuery.data?.totalCreditMinor ?? '0'}</strong>
          </div>
          <Table
            loading={tbQuery.isLoading}
            rows={(tbQuery.data?.rows ?? []).map((r) => ({ ...r, id: r.code }))}
            emptyText="No journal activity yet."
            columns={[
              { key: 'code', header: 'Code', render: (r) => <strong>{r.code}</strong> },
              { key: 'name', header: 'Account', render: (r) => r.name },
              { key: 'type', header: 'Type', render: (r) => r.accountType },
              { key: 'dr', header: 'Debit (minor)', render: (r) => r.debitMinor },
              { key: 'cr', header: 'Credit (minor)', render: (r) => r.creditMinor },
            ]}
          />
        </Card>
      ) : null}

      {tab === 'journals' ? (
        <Table
          loading={jrnQuery.isLoading}
          rows={jrnQuery.data ?? []}
          emptyText="No journals posted yet."
          columns={[
            { key: 'num', header: 'Entry', render: (j) => <strong>{j.entryNumber}</strong> },
            { key: 'date', header: 'Date', render: (j) => j.postingDate },
            { key: 'src', header: 'Source', render: (j) => j.sourceType },
            { key: 'desc', header: 'Description', render: (j) => j.description },
          ]}
        />
      ) : null}

      {tab === 'recon' ? (
        <div>
          <div style={{ marginBottom: 12 }}>
            <Button
              type="button"
              size="sm"
              onClick={async () => {
                try {
                  const res = (
                    await api.post<{ data: { checkedWallets: number; exceptionsCreated: number } }>('/reconciliation/run')
                  ).data;
                  await qc.invalidateQueries({ queryKey: ['reconciliation'] });
                  toast.push(
                    `Checked ${res.checkedWallets} wallet(s); ${res.exceptionsCreated} exception(s) found.`,
                    'info',
                  );
                } catch (err) {
                  toast.push(err instanceof Error ? err.message : 'Reconciliation check failed', 'error');
                }
              }}
            >
              Run Reconciliation Check
            </Button>
          </div>
          <Table
            loading={exQuery.isLoading}
            rows={exQuery.data ?? []}
            emptyText="No reconciliation exceptions — wallets match journal sums."
            columns={[
              { key: 'chk', header: 'Check', render: (e) => e.checkType },
              { key: 'diff', header: 'Difference (minor)', render: (e) => e.differenceMinor },
              { key: 'status', header: 'Status', render: (e) => <Badge tone={e.status === 'RESOLVED' ? 'success' : 'danger'}>{e.status}</Badge> },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}

export default function LedgerPage() {
  return <AppShell>{(me) => <LedgerContent canReadReports={me.permissions.includes('finance.report.read')} />}</AppShell>;
}
