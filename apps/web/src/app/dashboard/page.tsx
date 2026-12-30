'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Card, ErrorState, LoadingState } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

interface DashboardSummary {
  scope: 'platform' | 'tenant' | 'branch';
  tenant: { id: string; name: string; slug: string; status: string } | null;
  counts: Record<string, number | null>;
  permissions: number;
  pendingRelogin: boolean;
}

function DashboardContent() {
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.get<{ data: DashboardSummary }>('/dashboard')).data,
  });

  if (query.isLoading) return <LoadingState />;
  if (query.isError || !query.data)
    return <ErrorState message="Could not load dashboard summary." onRetry={() => void query.refetch()} />;

  const d = query.data;
  const labelMap: Record<string, string> = {
    tenants: 'ISP Workspaces',
    branches: 'Branches',
    staff: 'Staff Members',
    activeStaff: 'Active Staff',
    auditEvents: 'Audit Events',
    files: 'Files',
  };
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>Dashboard</h1>
        <Badge tone="info">{d.scope.toUpperCase()}</Badge>
        {d.tenant ? <span style={{ color: 'var(--isp-muted)', fontSize: 13 }}>{d.tenant.name}</span> : null}
      </div>
      <div className="isp-grid">
        {Object.entries(d.counts).map(([key, value]) => (
          <Card key={key}>
            <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{labelMap[key] ?? key}</div>
            <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>{value === null ? '—' : value}</div>
          </Card>
        ))}
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Active Permissions</div>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>{d.permissions}</div>
        </Card>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return <AppShell>{() => <DashboardContent />}</AppShell>;
}
