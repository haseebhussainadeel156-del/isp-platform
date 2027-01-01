'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Card, ErrorState, LoadingState } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import type { MePayload } from '@/lib/api';

interface DashboardSummary {
  scope: 'platform' | 'tenant' | 'branch';
  tenant: { id: string; name: string; slug: string; status: string } | null;
  counts: Record<string, number | null>;
  permissions: number;
  pendingRelogin: boolean;
}

function DashboardContent({ me }: { me: MePayload }) {
  const perms = new Set(me.permissions);
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.get<{ data: DashboardSummary }>('/dashboard')).data,
  });

  if (query.isLoading) return <LoadingState />;
  if (query.isError || !query.data)
    return <ErrorState message="Could not load dashboard summary." onRetry={() => void query.refetch()} />;

  const d = query.data;
  const labelMap: Record<string, string> = {
    tenants: 'ISP workspaces',
    branches: 'Branches',
    staff: 'Staff members',
    activeStaff: 'Active staff',
    auditEvents: 'Activity entries',
    files: 'Files',
  };

  const quickActions = [
    {
      href: '/subscribers',
      title: 'Customers',
      desc: 'Add, activate, renew, or manage internet plans.',
      show: perms.has('subscriber.subscriber.read'),
    },
    {
      href: '/partners',
      title: 'Partners & wallets',
      desc: 'Check Franchises, Dealers, Sub-Dealers, and balances.',
      show: perms.has('partner.partner.read'),
    },
    {
      href: '/packages',
      title: 'Packages',
      desc: 'Create or update internet plans and pricing.',
      show: perms.has('catalog.package.read'),
    },
    {
      href: '/payments',
      title: 'Payments',
      desc: 'View receipts and confirm staff cash handovers.',
      show: perms.has('billing.payment.read'),
    },
    {
      href: '/billing',
      title: 'Bills',
      desc: 'Review open, paid, and trust bills.',
      show: perms.has('billing.invoice.read'),
    },
    {
      href: '/staff',
      title: 'Staff & permissions',
      desc: 'Invite team members and manage access.',
      show: perms.has('identity.user.read'),
    },
  ].filter((a) => a.show);

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0 }}>
          {d.tenant ? d.tenant.name : 'Platform dashboard'}
        </h1>
        <p style={{ margin: '4px 0 0', color: 'var(--isp-muted)', fontSize: 13.5 }}>
          Overview of your workspace activity and quick shortcuts.
        </p>
      </div>

      <div className="isp-grid">
        {Object.entries(d.counts).map(([key, value]) => (
          <Card key={key}>
            <div className="isp-detail-label">{labelMap[key] ?? key}</div>
            <div className="isp-kpi-value">{value === null ? '—' : value.toLocaleString()}</div>
          </Card>
        ))}
        <Card>
          <div className="isp-detail-label">Active permissions</div>
          <div className="isp-kpi-value">{d.permissions}</div>
        </Card>
      </div>

      {quickActions.length > 0 ? (
        <section style={{ marginTop: 28 }}>
          <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>Quick shortcuts</h2>
          <div className="isp-quick-links">
            {quickActions.map((a) => (
              <Link key={a.href} href={a.href} className="isp-quick-link">
                <span className="isp-quick-link-title">{a.title}</span>
                <span className="isp-quick-link-desc">{a.desc}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function DashboardPage() {
  return <AppShell>{(me) => <DashboardContent me={me} />}</AppShell>;
}
