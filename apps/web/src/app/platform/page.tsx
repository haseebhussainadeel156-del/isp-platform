'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, LoadingState, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { CURRENCY_OPTIONS, LOCALE_OPTIONS, TIMEZONE_OPTIONS } from '@/lib/constants';
import { t } from '@/lib/i18n';

interface OverviewData {
  tenants: { total: number; active: number; suspended: number };
  branches: number;
  staff: number;
  subscribers: { total: number; active: number };
  partners: { total: number; franchises: number; dealers: number; subDealers: number };
  audit24h: { total: number; denied: number };
}

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  taxMode: 'TENANT_ONLY' | 'PARTNER_OVERRIDE';
  branchCount: number;
  staffCount: number;
  subscriberCount?: number;
  partnerCount?: number;
  owner: { email: string; name: string } | null;
}

interface AuditRow {
  id: string;
  createdAt: string;
  tenantId: string | null;
  tenantSlug: string | null;
  actorType: string;
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: string;
  correlationId: string | null;
  metadata: unknown;
}

interface PagedResult<T> {
  data: T[];
  meta: { nextCursor: string | null; hasMore: boolean };
}

function PlatformContent() {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = React.useState('tenants');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [switchTarget, setSwitchTarget] = React.useState<TenantRow | null>(null);
  const [switchReason, setSwitchReason] = React.useState('');
  const [manageTarget, setManageTarget] = React.useState<TenantRow | null>(null);
  const [manageName, setManageName] = React.useState('');
  const [auditDetail, setAuditDetail] = React.useState<AuditRow | null>(null);
  const [createdResult, setCreatedResult] = React.useState<{
    slug: string;
    ownerEmail: string;
    status: string;
    inviteUrl: string | null;
  } | null>(null);

  // Tenant filters + pagination
  const [tenantSearch, setTenantSearch] = React.useState('');
  const [tenantStatus, setTenantStatus] = React.useState('');
  const [extraTenants, setExtraTenants] = React.useState<TenantRow[]>([]);
  const [tenantsCursor, setTenantsCursor] = React.useState<string | null>(null);

  // Audit filters + pagination
  const [auditTenantId, setAuditTenantId] = React.useState('');
  const [auditAction, setAuditAction] = React.useState('');
  const [auditOutcome, setAuditOutcome] = React.useState('');
  const [auditCorr, setAuditCorr] = React.useState('');
  const [extraAudit, setExtraAudit] = React.useState<AuditRow[]>([]);
  const [auditCursor, setAuditCursor] = React.useState<string | null>(null);

  // Create ISP form
  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [ownerEmail, setOwnerEmail] = React.useState('');
  const [ownerName, setOwnerName] = React.useState('');
  const [branchName, setBranchName] = React.useState('Head Office');
  const [timezone, setTimezone] = React.useState('UTC');
  const [currency, setCurrency] = React.useState('USD');
  const [locale, setLocale] = React.useState('en');
  const [ownerPassword, setOwnerPassword] = React.useState('');

  const overviewQuery = useQuery({
    queryKey: ['platform', 'overview'],
    queryFn: async () => (await api.get<{ data: OverviewData }>('/platform/overview')).data,
  });

  const tenantsQuery = useQuery({
    queryKey: ['platform', 'tenants', tenantSearch, tenantStatus],
    queryFn: async () =>
      api.get<PagedResult<TenantRow>>('/tenants', {
        limit: 25,
        q: tenantSearch.trim() || undefined,
        status: tenantStatus || undefined,
      }),
    enabled: tab === 'tenants' || tab === 'audit',
  });

  const entitlementsQuery = useQuery({
    queryKey: ['platform', 'entitlements', manageTarget?.id],
    enabled: Boolean(manageTarget),
    queryFn: async () =>
      (await api.get<{ data: Record<string, boolean> }>(`/tenants/${manageTarget!.id}/entitlements`)).data,
  });

  const auditQuery = useQuery({
    queryKey: ['platform', 'audit', auditTenantId, auditAction, auditOutcome, auditCorr],
    queryFn: async () =>
      api.get<PagedResult<AuditRow>>('/platform/audit', {
        limit: 30,
        tenantId: auditTenantId || undefined,
        action: auditAction.trim() || undefined,
        outcome: auditOutcome || undefined,
        correlationId: auditCorr.trim() || undefined,
      }),
    enabled: tab === 'audit',
  });

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: async () => (await api.get<{ data: { status: string; database: string; time: string } }>('/health')).data,
    enabled: tab === 'health',
  });

  React.useEffect(() => {
    setExtraTenants([]);
    setTenantsCursor(tenantsQuery.data?.meta?.nextCursor ?? null);
  }, [tenantsQuery.data]);

  React.useEffect(() => {
    setExtraAudit([]);
    setAuditCursor(auditQuery.data?.meta?.nextCursor ?? null);
  }, [auditQuery.data]);

  const tenantRows = [...(tenantsQuery.data?.data ?? []), ...extraTenants];
  const auditRows = [...(auditQuery.data?.data ?? []), ...extraAudit];

  async function loadMoreTenants() {
    if (!tenantsCursor) return;
    try {
      const res = await api.get<PagedResult<TenantRow>>('/tenants', {
        limit: 25,
        cursor: tenantsCursor,
        q: tenantSearch.trim() || undefined,
        status: tenantStatus || undefined,
      });
      setExtraTenants((prev) => [...prev, ...res.data]);
      setTenantsCursor(res.meta.nextCursor);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to load more tenants', 'error');
    }
  }

  async function loadMoreAudit() {
    if (!auditCursor) return;
    try {
      const res = await api.get<PagedResult<AuditRow>>('/platform/audit', {
        limit: 30,
        cursor: auditCursor,
        tenantId: auditTenantId || undefined,
        action: auditAction.trim() || undefined,
        outcome: auditOutcome || undefined,
        correlationId: auditCorr.trim() || undefined,
      });
      setExtraAudit((prev) => [...prev, ...res.data]);
      setAuditCursor(res.meta.nextCursor);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to load more audit events', 'error');
    }
  }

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
        branchName: branchName.trim() || 'Head Office',
        timezone: timezone.trim() || 'UTC',
        currency: currency.trim().toUpperCase() || 'USD',
        locale: locale.trim() || 'en',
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
      await qc.invalidateQueries({ queryKey: ['platform'] });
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

  async function handleRenameTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!manageTarget) return;
    try {
      await api.patch(`/tenants/${manageTarget.id}`, { name: manageName.trim() });
      setManageTarget({ ...manageTarget, name: manageName.trim() });
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.push('ISP renamed.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Rename failed', 'error');
    }
  }

  async function handleToggleStatus(target: TenantRow) {
    const next = target.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (
      next === 'SUSPENDED' &&
      !window.confirm(`Suspend ${target.name}? Active staff sessions for this ISP will be revoked immediately.`)
    ) {
      return;
    }
    try {
      await api.patch(`/tenants/${target.id}`, { status: next });
      if (manageTarget?.id === target.id) setManageTarget({ ...target, status: next });
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.push(next === 'SUSPENDED' ? `${target.name} suspended.` : `${target.name} reactivated.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Status update failed', 'error');
    }
  }

  async function handleToggleTaxMode(target: TenantRow) {
    const next = target.taxMode === 'PARTNER_OVERRIDE' ? 'TENANT_ONLY' : 'PARTNER_OVERRIDE';
    try {
      await api.put(`/tenants/${target.id}/tax-mode`, { mode: next });
      if (manageTarget?.id === target.id) setManageTarget({ ...target, taxMode: next });
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.push(
        next === 'PARTNER_OVERRIDE'
          ? `Enabled per-partner tax overrides for ${target.name}.`
          : `Set ${target.name} back to tenant-only tax.`,
        'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to update tax mode', 'error');
    }
  }

  async function handleToggleEntitlement(tenantId: string, mod: string, nextValue: boolean) {
    try {
      await api.put(`/tenants/${tenantId}/entitlements/${mod}`, { value: nextValue });
      await qc.invalidateQueries({ queryKey: ['platform', 'entitlements', tenantId] });
      toast.push(`Module "${mod}" ${nextValue ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to update entitlement', 'error');
    }
  }

  const ov = overviewQuery.data;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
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

      {/* Cross-tenant overview KPI cards (no workspace switch required) */}
      <div className="isp-grid" style={{ marginBottom: 16 }}>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>ISP Workspaces</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{ov ? ov.tenants.total : '—'}</div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
            {ov ? `${ov.tenants.active} active · ${ov.tenants.suspended} suspended` : 'Loading…'}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Subscribers (All ISPs)</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{ov ? ov.subscribers.total : '—'}</div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{ov ? `${ov.subscribers.active} active` : 'Loading…'}</div>
        </Card>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Partners (All ISPs)</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{ov ? ov.partners.total : '—'}</div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
            {ov ? `${ov.partners.franchises} F · ${ov.partners.dealers} D · ${ov.partners.subDealers} SD` : 'Loading…'}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Branches / Staff</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{ov ? `${ov.branches} / ${ov.staff}` : '—'}</div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Across all workspaces</div>
        </Card>
        <Card>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Audit Events (24h)</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{ov ? ov.audit24h.total : '—'}</div>
          <div style={{ fontSize: 12, color: ov && ov.audit24h.denied > 0 ? 'var(--isp-danger)' : 'var(--isp-muted)' }}>
            {ov ? `${ov.audit24h.denied} denied` : 'Loading…'}
          </div>
        </Card>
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
        <div>
          <Card>
            <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
              <Input
                label="Search ISPs"
                placeholder="Name or slug…"
                value={tenantSearch}
                onChange={(e) => setTenantSearch(e.target.value)}
              />
              <Select
                label="Status"
                value={tenantStatus}
                onChange={(e) => setTenantStatus(e.target.value)}
                options={[
                  { value: '', label: 'All statuses' },
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'SUSPENDED', label: 'Suspended' },
                ]}
              />
            </div>
          </Card>

          <div style={{ marginTop: 12 }}>
            {tenantsQuery.isError ? (
              <ErrorState message="Could not load tenants." onRetry={() => void tenantsQuery.refetch()} />
            ) : (
              <>
                <Table
                  loading={tenantsQuery.isLoading}
                  rows={tenantRows}
                  emptyText="No ISP workspaces found."
                  columns={[
                    { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
                    { key: 'slug', header: 'Slug', render: (r) => r.slug },
                    { key: 'owner', header: 'Owner', render: (r) => r.owner?.email ?? '—' },
                    {
                      key: 'counts',
                      header: 'Br / Stf / Sub / Ptr',
                      render: (r) =>
                        `${r.branchCount} / ${r.staffCount} / ${r.subscriberCount ?? 0} / ${r.partnerCount ?? 0}`,
                    },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (r) => <Badge tone={r.status === 'ACTIVE' ? 'success' : 'danger'}>{r.status}</Badge>,
                    },
                    {
                      key: 'taxMode',
                      header: 'Tax Mode',
                      render: (r) => (
                        <Badge tone={r.taxMode === 'PARTNER_OVERRIDE' ? 'info' : 'neutral'}>
                          {r.taxMode === 'PARTNER_OVERRIDE' ? 'Partner Override' : 'Tenant Only'}
                        </Badge>
                      ),
                    },
                    {
                      key: 'actions',
                      header: '',
                      render: (r) => (
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setManageTarget(r);
                              setManageName(r.name);
                            }}
                          >
                            Manage
                          </Button>
                          {r.status === 'ACTIVE' ? (
                            <Button type="button" size="sm" onClick={() => setSwitchTarget(r)}>
                              Enter
                            </Button>
                          ) : null}
                        </div>
                      ),
                    },
                  ]}
                />
                {tenantsCursor ? (
                  <div style={{ marginTop: 10, textAlign: 'center' }}>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void loadMoreTenants()}>
                      Load more ISPs
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'audit' ? (
        <div>
          <Card>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <Select
                label="Tenant"
                value={auditTenantId}
                onChange={(e) => setAuditTenantId(e.target.value)}
                options={[
                  { value: '', label: 'All tenants' },
                  ...tenantRows.map((tr) => ({ value: tr.id, label: `${tr.name} (${tr.slug})` })),
                ]}
              />
              <Input label="Action" placeholder="e.g. tenant.suspended" value={auditAction} onChange={(e) => setAuditAction(e.target.value)} />
              <Select
                label="Outcome"
                value={auditOutcome}
                onChange={(e) => setAuditOutcome(e.target.value)}
                options={[
                  { value: '', label: 'All outcomes' },
                  { value: 'SUCCESS', label: 'Success' },
                  { value: 'DENIED', label: 'Denied' },
                ]}
              />
              <Input label="Correlation ID" placeholder="Request ID…" value={auditCorr} onChange={(e) => setAuditCorr(e.target.value)} />
            </div>
          </Card>
          <div style={{ marginTop: 12 }}>
            {auditQuery.isError ? (
              <ErrorState message="Could not load platform audit." onRetry={() => void auditQuery.refetch()} />
            ) : (
              <>
                <Table
                  loading={auditQuery.isLoading}
                  rows={auditRows}
                  columns={[
                    { key: 'time', header: 'Time', render: (r) => new Date(r.createdAt).toLocaleString() },
                    { key: 'tenant', header: 'Tenant', render: (r) => r.tenantSlug ?? 'platform' },
                    { key: 'actor', header: 'Actor', render: (r) => <Badge tone="neutral">{r.actorType}</Badge> },
                    { key: 'action', header: 'Action', render: (r) => <strong>{r.action}</strong> },
                    {
                      key: 'outcome',
                      header: 'Outcome',
                      render: (r) => <Badge tone={r.outcome === 'SUCCESS' ? 'success' : 'danger'}>{r.outcome}</Badge>,
                    },
                    {
                      key: 'det',
                      header: '',
                      render: (r) => (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setAuditDetail(r)}>
                          Details
                        </Button>
                      ),
                    },
                  ]}
                />
                {auditCursor ? (
                  <div style={{ marginTop: 10, textAlign: 'center' }}>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void loadMoreAudit()}>
                      Load more events
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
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

      {/* Manage Tenant Modal (Rename, Status, Tax Mode, Entitlements, Enter) */}
      <Modal open={Boolean(manageTarget)} title={`Manage — ${manageTarget?.name ?? ''}`} onClose={() => setManageTarget(null)}>
        {manageTarget ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <form onSubmit={(e) => void handleRenameTenant(e)} style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
              <Input label="Workspace Name" required value={manageName} onChange={(e) => setManageName(e.target.value)} />
              <Button type="submit" size="sm">
                Rename
              </Button>
            </form>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button
                type="button"
                size="sm"
                variant={manageTarget.status === 'ACTIVE' ? 'danger' : 'secondary'}
                onClick={() => void handleToggleStatus(manageTarget)}
              >
                {manageTarget.status === 'ACTIVE' ? 'Suspend Workspace' : 'Reactivate Workspace'}
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => void handleToggleTaxMode(manageTarget)}>
                Tax Mode: {manageTarget.taxMode === 'PARTNER_OVERRIDE' ? 'Partner Override (toggle)' : 'Tenant Only (toggle)'}
              </Button>
              {manageTarget.status === 'ACTIVE' ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const target = manageTarget;
                    setManageTarget(null);
                    setSwitchTarget(target);
                  }}
                >
                  Enter Workspace
                </Button>
              ) : null}
            </div>

            <div>
              <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>Module Entitlements</h3>
              {entitlementsQuery.isLoading ? (
                <LoadingState />
              ) : entitlementsQuery.isError ? (
                <ErrorState message="Could not load entitlements." />
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                  {Object.entries(entitlementsQuery.data ?? {}).map(([mod, enabled]) => (
                    <Card key={mod}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <strong style={{ fontSize: 12, textTransform: 'uppercase' }}>{mod}</strong>
                        <Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? 'On' : 'Off'}</Badge>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleToggleEntitlement(manageTarget.id, mod, !enabled)}
                      >
                        {enabled ? 'Disable' : 'Enable'}
                      </Button>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={Boolean(auditDetail)} title={`Audit Detail — ${auditDetail?.action ?? ''}`} onClose={() => setAuditDetail(null)}>
        {auditDetail ? (
          <div style={{ fontSize: 13, display: 'grid', gap: 6 }}>
            <div><strong>Time:</strong> {new Date(auditDetail.createdAt).toLocaleString()}</div>
            <div><strong>Tenant:</strong> {auditDetail.tenantSlug ?? 'platform'}</div>
            <div><strong>Actor:</strong> {auditDetail.actorType} ({auditDetail.actorUserId ?? '—'})</div>
            <div><strong>Resource:</strong> {auditDetail.resourceType} ({auditDetail.resourceId ?? '—'})</div>
            <div><strong>Correlation ID:</strong> {auditDetail.correlationId ?? '—'}</div>
            <pre style={{ fontSize: 12, background: 'var(--isp-bg)', padding: 10, borderRadius: 6, overflowX: 'auto' }}>
              {JSON.stringify(auditDetail.metadata, null, 2)}
            </pre>
          </div>
        ) : null}
      </Modal>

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
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <Input label="Head Office Name" value={branchName} onChange={(e) => setBranchName(e.target.value)} />
              <Select
                label="Timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                options={TIMEZONE_OPTIONS}
              />
              <Select
                label="Currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                options={CURRENCY_OPTIONS.map((c) => ({ value: c.value, label: c.label }))}
              />
              <Select
                label="Locale"
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
                options={LOCALE_OPTIONS}
              />
            </div>
            <Input
              label="Owner Password (optional — leave blank for invite link)"
              type="password"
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
