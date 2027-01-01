'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Select, Table } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

interface AuditRow {
  id: string;
  createdAt: string;
  actorType: string;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: string;
  correlationId: string | null;
}

function humanAction(action: string) {
  return action.replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function humanActor(actor: string) {
  if (actor === 'PLATFORM_OWNER') return 'Platform owner';
  if (actor === 'USER') return 'Staff / User';
  return actor.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

function AuditContent({ canReadBranches }: { canReadBranches: boolean }) {
  const [branchId, setBranchId] = React.useState('');
  const [action, setAction] = React.useState('');
  const [outcome, setOutcome] = React.useState('');
  const [correlationId, setCorrelationId] = React.useState('');
  const [applied, setApplied] = React.useState<{
    branchId?: string;
    action?: string;
    outcome?: string;
    correlationId?: string;
  }>({});

  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-audit'],
    enabled: canReadBranches,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/branches?limit=100')).data,
  });

  const query = useQuery({
    queryKey: ['audit', applied],
    queryFn: async () => (await api.get<{ data: AuditRow[] }>('/audit', applied)).data,
  });

  function applyFilters(e: React.FormEvent) {
    e.preventDefault();
    setApplied({
      ...(branchId ? { branchId } : {}),
      ...(action.trim() ? { action: action.trim() } : {}),
      ...(outcome ? { outcome } : {}),
      ...(correlationId.trim() ? { correlationId: correlationId.trim() } : {}),
    });
  }

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0 }}>Activity Log</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
          See who changed what and when across your workspace.
        </p>
      </div>

      <Card>
        <form onSubmit={applyFilters} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
          {canReadBranches && (branchesQuery.data ?? []).length > 1 ? (
            <div style={{ minWidth: 180 }}>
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
          <div style={{ flex: '1 1 200px' }}>
            <Input
              label="Action"
              placeholder="e.g. wallet, subscriber, partner"
              value={action}
              onChange={(e) => setAction(e.target.value)}
            />
          </div>
          <div style={{ minWidth: 160 }}>
            <Select
              label="Result"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              options={[
                { value: '', label: 'All results' },
                { value: 'SUCCESS', label: 'Succeeded' },
                { value: 'DENIED', label: 'Blocked' },
              ]}
            />
          </div>
          <div style={{ flex: '1 1 180px' }}>
            <Input
              label="Request ID (optional)"
              placeholder="req-..."
              value={correlationId}
              onChange={(e) => setCorrelationId(e.target.value)}
            />
          </div>
          <Button type="submit" style={{ marginBottom: 13 }}>
            Filter
          </Button>
        </form>
      </Card>

      <div style={{ marginTop: 16 }}>
        {query.isError ? (
          <ErrorState message="Could not load activity log." onRetry={() => void query.refetch()} />
        ) : (
          <Table
            loading={query.isLoading}
            rows={query.data ?? []}
            emptyText="No matching activity yet."
            columns={[
              { key: 'time', header: 'Date & time', render: (r) => <span style={{ whiteSpace: 'nowrap' }}>{new Date(r.createdAt).toLocaleString()}</span> },
              { key: 'actor', header: 'Who', render: (r) => humanActor(r.actorType) },
              { key: 'action', header: 'What happened', render: (r) => <strong>{humanAction(r.action)}</strong> },
              {
                key: 'outcome',
                header: 'Result',
                render: (r) => (
                  <Badge tone={r.outcome === 'SUCCESS' ? 'success' : 'danger'}>
                    {r.outcome === 'SUCCESS' ? 'Succeeded' : 'Blocked'}
                  </Badge>
                ),
              },
              { key: 'resource', header: 'Area', render: (r) => r.resourceType ? humanAction(r.resourceType) : '—' },
            ]}
          />
        )}
      </div>
    </div>
  );
}

export default function AuditPage() {
  return (
    <AppShell>
      {(me) => <AuditContent canReadBranches={me.permissions.includes('organization.branch.read')} />}
    </AppShell>
  );
}
