'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { formatMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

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

function accountTypeLabel(t: string) {
  if (t === 'ASSET') return 'Asset';
  if (t === 'LIABILITY') return 'Liability';
  if (t === 'EQUITY') return 'Equity';
  if (t === 'REVENUE') return 'Income';
  if (t === 'EXPENSE') return 'Expense';
  if (t === 'CONTRA') return 'Adjustment';
  return t;
}

function sourceLabel(s: string) {
  return s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

function LedgerContent({
  canReadReports,
  canReadBranches,
}: {
  canReadReports: boolean;
  canReadBranches: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { currency } = useTenantCurrency();
  const [tab, setTab] = React.useState(canReadReports ? 'tb' : 'journals');
  const [branchId, setBranchId] = React.useState('');

  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-ledger'],
    enabled: canReadBranches,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/branches?limit=100')).data,
  });

  const tbQuery = useQuery({
    queryKey: ['reports', 'tb', branchId],
    enabled: canReadReports && tab === 'tb',
    queryFn: async () =>
      (
        await api.get<{
          data: { balanced: boolean; totalDebitMinor: string; totalCreditMinor: string; rows: TrialRow[] };
        }>(branchId ? `/reports/trial-balance?branchId=${branchId}` : '/reports/trial-balance')
      ).data,
  });
  const jrnQuery = useQuery({
    queryKey: ['ledger', 'journals', branchId],
    enabled: tab === 'journals',
    queryFn: async () =>
      (
        await api.get<{ data: JournalRow[] }>(
          branchId ? `/ledger/journals?branchId=${branchId}` : '/ledger/journals',
        )
      ).data,
  });
  const exQuery = useQuery({
    queryKey: ['reconciliation', 'exceptions'],
    enabled: canReadReports && tab === 'recon',
    queryFn: async () => (await api.get<{ data: ExceptionRow[] }>('/reconciliation/exceptions')).data,
  });

  const tabs = [
    ...(canReadReports ? [{ id: 'tb', label: 'Account Summary' }] : []),
    { id: 'journals', label: 'Transaction Log' },
    ...(canReadReports ? [{ id: 'recon', label: 'Wallet Check' }] : []),
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0 }}>Reports</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Review account balances, transaction history, and make sure all wallets match your books.
          </p>
        </div>
        {canReadBranches && (branchesQuery.data ?? []).length > 1 ? (
          <div style={{ minWidth: 220 }}>
            <Select
              label="Branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              options={[
                { value: '', label: 'All branches' },
                ...(branchesQuery.data ?? []).map((b) => ({
                  value: b.id,
                  label: `${b.name} (${b.code})`,
                })),
              ]}
            />
          </div>
        ) : null}
      </div>

      <Tabs activeId={tab} onChange={setTab} items={tabs} />

      {tab === 'tb' ? (
        tbQuery.isError ? (
          <ErrorState message="Could not load account summary." onRetry={() => void tbQuery.refetch()} />
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            <div className="isp-grid">
              <Card>
                <div className="isp-detail-label">Balance status</div>
                <div style={{ marginTop: 8 }}>
                  <Badge tone={tbQuery.data?.balanced ? 'success' : 'danger'}>
                    {tbQuery.data?.balanced ? 'Balanced' : 'Needs check'}
                  </Badge>
                </div>
              </Card>
              <Card>
                <div className="isp-detail-label">Total debits</div>
                <div className="isp-kpi-value">{formatMinor(tbQuery.data?.totalDebitMinor ?? '0', currency)}</div>
              </Card>
              <Card>
                <div className="isp-detail-label">Total credits</div>
                <div className="isp-kpi-value">{formatMinor(tbQuery.data?.totalCreditMinor ?? '0', currency)}</div>
              </Card>
            </div>
            <Table
              loading={tbQuery.isLoading}
              rows={(tbQuery.data?.rows ?? []).map((r) => ({ ...r, id: r.code }))}
              emptyText="No account activity yet."
              columns={[
                { key: 'code', header: 'Code', render: (r) => <strong>{r.code}</strong> },
                { key: 'name', header: 'Account', render: (r) => r.name },
                { key: 'type', header: 'Category', render: (r) => <Badge tone="neutral">{accountTypeLabel(r.accountType)}</Badge> },
                { key: 'dr', header: 'Debit', render: (r) => formatMinor(r.debitMinor, currency) },
                { key: 'cr', header: 'Credit', render: (r) => formatMinor(r.creditMinor, currency) },
              ]}
            />
          </div>
        )
      ) : null}

      {tab === 'journals' ? (
        jrnQuery.isError ? (
          <ErrorState message="Could not load transaction log." onRetry={() => void jrnQuery.refetch()} />
        ) : (
          <Table
            loading={jrnQuery.isLoading}
            rows={jrnQuery.data ?? []}
            emptyText="No transactions recorded yet."
            columns={[
              { key: 'num', header: 'Entry #', render: (j) => <strong>{j.entryNumber}</strong> },
              { key: 'date', header: 'Date', render: (j) => new Date(j.postingDate).toLocaleDateString() },
              { key: 'src', header: 'Type', render: (j) => <Badge tone="info">{sourceLabel(j.sourceType)}</Badge> },
              { key: 'desc', header: 'Details', render: (j) => j.description },
            ]}
          />
        )
      ) : null}

      {tab === 'recon' ? (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--isp-muted)' }}>
              Compares every partner wallet against recorded transactions to catch any mismatch.
            </p>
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
                    res.exceptionsCreated === 0
                      ? `All ${res.checkedWallets} wallet(s) match perfectly.`
                      : `Checked ${res.checkedWallets} wallet(s); found ${res.exceptionsCreated} mismatch(es).`,
                    res.exceptionsCreated === 0 ? 'success' : 'info',
                  );
                } catch (err) {
                  toast.push(err instanceof Error ? err.message : 'Could not run wallet check.', 'error');
                }
              }}
            >
              Check all wallets
            </Button>
          </div>
          {exQuery.isError ? (
            <ErrorState message="Could not load wallet checks." onRetry={() => void exQuery.refetch()} />
          ) : (
            <Table
              loading={exQuery.isLoading}
              rows={exQuery.data ?? []}
              emptyText="All wallets match your books."
              columns={[
                { key: 'chk', header: 'Check', render: (e) => sourceLabel(e.checkType) },
                { key: 'diff', header: 'Difference', render: (e) => <strong>{formatMinor(e.differenceMinor, currency)}</strong> },
                {
                  key: 'status',
                  header: 'Status',
                  render: (e) => (
                    <Badge tone={e.status === 'RESOLVED' ? 'success' : 'danger'}>
                      {e.status === 'RESOLVED' ? 'Resolved' : 'Open'}
                    </Badge>
                  ),
                },
              ]}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function LedgerPage() {
  return (
    <AppShell>
      {(me) => (
        <LedgerContent
          canReadReports={me.permissions.includes('finance.report.read')}
          canReadBranches={me.permissions.includes('organization.branch.read')}
        />
      )}
    </AppShell>
  );
}
