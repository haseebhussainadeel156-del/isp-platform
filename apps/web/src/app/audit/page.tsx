'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Select, Table } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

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

function AuditContent() {
  const [action, setAction] = React.useState('');
  const [outcome, setOutcome] = React.useState('');
  const [correlationId, setCorrelationId] = React.useState('');
  const [applied, setApplied] = React.useState<{ action?: string; outcome?: string; correlationId?: string }>({});

  const query = useQuery({
    queryKey: ['audit', applied],
    queryFn: async () => (await api.get<{ data: AuditRow[] }>('/audit', applied)).data,
  });

  function applyFilters(e: React.FormEvent) {
    e.preventDefault();
    setApplied({
      ...(action.trim() ? { action: action.trim() } : {}),
      ...(outcome ? { outcome } : {}),
      ...(correlationId.trim() ? { correlationId: correlationId.trim() } : {}),
    });
  }

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.audit.title}</h1>
      <Card>
        <form onSubmit={applyFilters} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
          <Input
            label="Action"
            placeholder="settings.updated"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          />
          <Select
            label="Outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            options={[
              { value: '', label: 'All' },
              { value: 'SUCCESS', label: 'SUCCESS' },
              { value: 'DENIED', label: 'DENIED' },
            ]}
          />
          <Input
            label="Correlation ID"
            placeholder="req-..."
            value={correlationId}
            onChange={(e) => setCorrelationId(e.target.value)}
          />
          <Button type="submit" style={{ marginBottom: 12 }}>
            Filter
          </Button>
        </form>
      </Card>

      <div style={{ marginTop: 14 }}>
        {query.isError ? (
          <ErrorState message="Could not load audit trail." onRetry={() => void query.refetch()} />
        ) : (
          <Table
            loading={query.isLoading}
            rows={query.data ?? []}
            emptyText="No matching audit events."
            columns={[
              { key: 'time', header: 'Time', render: (r) => new Date(r.createdAt).toLocaleString() },
              { key: 'actor', header: 'Actor', render: (r) => r.actorType },
              { key: 'action', header: 'Action', render: (r) => <code>{r.action}</code> },
              {
                key: 'outcome',
                header: 'Outcome',
                render: (r) => <Badge tone={r.outcome === 'SUCCESS' ? 'success' : 'danger'}>{r.outcome}</Badge>,
              },
              { key: 'resource', header: 'Resource', render: (r) => `${r.resourceType ?? '—'}` },
              { key: 'corr', header: 'Correlation ID', render: (r) => r.correlationId ?? '—' },
            ]}
          />
        )}
      </div>
    </div>
  );
}

export default function AuditPage() {
  return <AppShell>{() => <AuditContent />}</AppShell>;
}
