'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, LoadingState, Modal, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  branchCount: number;
  staffCount: number;
  owner: { email: string; name: string } | null;
}

interface AuditRow {
  id: string;
  createdAt: string;
  tenantSlug: string | null;
  actorType: string;
  action: string;
  outcome: string;
  correlationId: string | null;
}

function PlatformContent() {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = React.useState('tenants');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [switchTarget, setSwitchTarget] = React.useState<TenantRow | null>(null);
  const [switchReason, setSwitchReason] = React.useState('');
  const [createdResult, setCreatedResult] = React.useState<{
    slug: string;
    ownerEmail: string;
    status: string;
    inviteUrl: string | null;
  } | null>(null);

  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [ownerEmail, setOwnerEmail] = React.useState('');
  const [ownerName, setOwnerName] = React.useState('');
  const [ownerPassword, setOwnerPassword] = React.useState('');

  const tenantsQuery = useQuery({
    queryKey: ['platform', 'tenants'],
    queryFn: async () => (await api.get<{ data: TenantRow[] }>('/tenants')).data,
    enabled: tab === 'tenants',
  });

  const auditQuery = useQuery({
    queryKey: ['platform', 'audit'],
    queryFn: async () => (await api.get<{ data: AuditRow[] }>('/platform/audit')).data,
    enabled: tab === 'audit',
  });

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: async () => (await api.get<{ data: { status: string; database: string; time: string } }>('/health')).data,
    enabled: tab === 'health',
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await api.post<{
        data: {
          tenant: { slug: string };
          owner: { email: string; status: string; inviteUrl: string | null };
        };
      }>('/tenants', {
        name,
        slug,
        ownerEmail,
        ownerName,
        ...(ownerPassword.trim() ? { ownerPassword: ownerPassword.trim() } : {}),
      });
      setCreatedResult({
        slug: res.data.tenant.slug,
        ownerEmail: res.data.owner.email,
        status: res.data.owner.status,
        inviteUrl: res.data.owner.inviteUrl,
      });
      setName('');
      setSlug('');
      setOwnerEmail('');
      setOwnerName('');
      setOwnerPassword('');
      await qc.invalidateQueries({ queryKey: ['platform', 'tenants'] });
      toast.push('ISP workspace created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to create ISP', 'error');
    }
  }

  async function handleSwitch(e: React.FormEvent) {
    e.preventDefault();
    if (!switchTarget) return;
    try {
      await api.post('/platform/switch-tenant', { tenantId: switchTarget.id, reason: switchReason });
      setSwitchTarget(null);
      setSwitchReason('');
      await qc.invalidateQueries();
      toast.push('Switched into tenant workspace (audited).', 'success');
      router.push('/dashboard');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Switch failed', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.platform.title}</h1>
        <Button
          type="button"
          onClick={() => {
            setCreatedResult(null);
            setCreateOpen(true);
          }}
        >
          {t.platform.createIsp}
        </Button>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'tenants', label: t.platform.tenantsTab },
          { id: 'audit', label: t.platform.auditTab },
          { id: 'health', label: t.platform.healthTab },
        ]}
      />

      {tab === 'tenants' ? (
        tenantsQuery.isError ? (
          <ErrorState message="Could not load tenants." onRetry={() => void tenantsQuery.refetch()} />
        ) : (
          <Table
            loading={tenantsQuery.isLoading}
            rows={tenantsQuery.data ?? []}
            emptyText="No ISP workspaces yet."
            columns={[
              { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'slug', header: 'Slug', render: (r) => r.slug },
              { key: 'owner', header: 'Owner', render: (r) => r.owner?.email ?? '—' },
              { key: 'counts', header: 'Branches / Staff', render: (r) => `${r.branchCount} / ${r.staffCount}` },
              {
                key: 'status',
                header: 'Status',
                render: (r) => <Badge tone={r.status === 'ACTIVE' ? 'success' : 'danger'}>{r.status}</Badge>,
              },
              {
                key: 'actions',
                header: '',
                render: (r) => (
                  <Button type="button" variant="secondary" size="sm" onClick={() => setSwitchTarget(r)}>
                    Enter workspace
                  </Button>
                ),
              },
            ]}
          />
        )
      ) : null}

      {tab === 'audit' ? (
        auditQuery.isError ? (
          <ErrorState message="Could not load platform audit." />
        ) : (
          <Table
            loading={auditQuery.isLoading}
            rows={auditQuery.data ?? []}
            columns={[
              { key: 'time', header: 'Time', render: (r) => new Date(r.createdAt).toLocaleString() },
              { key: 'tenant', header: 'Tenant', render: (r) => r.tenantSlug ?? 'platform' },
              { key: 'action', header: 'Action', render: (r) => r.action },
              {
                key: 'outcome',
                header: 'Outcome',
                render: (r) => <Badge tone={r.outcome === 'SUCCESS' ? 'success' : 'danger'}>{r.outcome}</Badge>,
              },
              { key: 'corr', header: 'Correlation ID', render: (r) => r.correlationId ?? '—' },
            ]}
          />
        )
      ) : null}

      {tab === 'health' ? (
        healthQuery.isLoading ? (
          <LoadingState />
        ) : healthQuery.data ? (
          <Card>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <strong>System Status:</strong>
              <Badge tone={healthQuery.data.status === 'ok' ? 'success' : 'warning'}>{healthQuery.data.status}</Badge>
              <span>Database: {healthQuery.data.database}</span>
            </div>
            <p style={{ fontSize: 12, color: 'var(--isp-muted)', marginBottom: 0 }}>Checked: {healthQuery.data.time}</p>
          </Card>
        ) : (
          <ErrorState message="Health check failed." />
        )
      ) : null}

      <Modal open={createOpen} title="Create ISP Workspace" onClose={() => setCreateOpen(false)}>
        {createdResult ? (
          <div>
            {createdResult.status === 'ACTIVE' ? (
              <p>
                ISP created! Owner <strong>{createdResult.ownerEmail}</strong> is active immediately (no SMTP needed).
                Sign in with workspace slug <strong>{createdResult.slug}</strong>.
              </p>
            ) : (
              <div>
                <p>ISP created! Share this owner invitation link:</p>
                <code
                  style={{
                    display: 'block',
                    padding: 10,
                    background: 'var(--isp-surface-subtle)',
                    wordBreak: 'break-all',
                  }}
                >
                  {createdResult.inviteUrl ?? 'Invite token hidden by EXPOSE_INVITE_TOKEN=false'}
                </code>
              </div>
            )}
            <div style={{ marginTop: 14, textAlign: 'right' }}>
              <Button type="button" onClick={() => setCreateOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleCreate(e)}>
            <Input label="ISP Name" required value={name} onChange={(e) => setName(e.target.value)} />
            <Input
              label="Slug"
              required
              placeholder="alpha-isp"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
            <Input label="Owner Name" required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
            <Input
              label="Owner Email"
              type="email"
              required
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
            />
            <Input
              label="Owner Password (min 10 chars — no SMTP needed)"
              type="password"
              required
              minLength={10}
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button type="submit">{t.common.create}</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(switchTarget)}
        title={`Enter ${switchTarget?.name ?? ''}`}
        onClose={() => setSwitchTarget(null)}
      >
        <form onSubmit={(e) => void handleSwitch(e)}>
          <Input
            label="Reason (recorded in audit log)"
            required
            minLength={5}
            placeholder="Onboarding support verification"
            value={switchReason}
            onChange={(e) => setSwitchReason(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setSwitchTarget(null)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">Enter workspace</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function PlatformPage() {
  return <AppShell>{() => <PlatformContent />}</AppShell>;
}
