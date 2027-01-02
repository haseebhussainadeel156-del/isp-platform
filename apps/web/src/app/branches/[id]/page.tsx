'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

interface BranchDetail {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  city: string | null;
  address: string | null;
  notes: string | null;
  status: string;
  staffCount?: number;
  partnerCount?: number;
  subscriberCount?: number;
  areaCount?: number;
  createdAt: string;
  updatedAt: string;
}

interface StaffItem {
  membershipId: string;
  email: string;
  name: string;
  status: string;
  roleTemplateCode: string | null;
  branch: { id: string; name: string } | null;
}

interface PartnerItem {
  id: string;
  code: string;
  name: string;
  tier: string;
  status: string;
  branchId: string | null;
}

interface AreaItem {
  id: string;
  name: string;
  code: string;
  areaType: string;
  status: string;
  branchId: string | null;
}

interface JournalItem {
  id: string;
  entryNumber: string;
  postingDate: string;
  sourceType: string;
  description: string;
  currency: string;
  lines: Array<{ debitMinor: string; creditMinor: string }>;
}

interface BranchSettingItem {
  key: string;
  value: unknown;
  isDefault: boolean;
}

interface AuditItem {
  id: string;
  createdAt: string;
  action: string;
  outcome: string;
  resourceType: string | null;
}

function formatMinor(value: bigint): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${neg ? '-' : ''}${whole.toLocaleString()}.${String(frac).padStart(2, '0')}`;
}

function BranchDetailContent({
  branchId,
  permissions,
}: {
  branchId: string;
  permissions: string[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const canUpdate = permissions.includes('organization.branch.update');
  const canReadStaff = permissions.includes('identity.user.read');
  const canReadPartners = permissions.includes('partner.partner.read');
  const canReadAreas = permissions.includes('organization.area.read');
  const canReadLedger = permissions.includes('finance.journal.read');
  const canReadSettings = permissions.includes('system.settings.read');
  const canReadAudit = permissions.includes('system.audit.read');

  const [editOpen, setEditOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [city, setCity] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const branchQuery = useQuery({
    queryKey: ['branch', branchId],
    queryFn: async () => (await api.get<{ data: BranchDetail }>(`/branches/${branchId}`)).data,
  });

  const staffQuery = useQuery({
    queryKey: ['staff', 'branch', branchId],
    enabled: canReadStaff,
    queryFn: async () => (await api.get<{ data: StaffItem[] }>('/staff')).data,
  });

  const partnersQuery = useQuery({
    queryKey: ['partners', 'branch', branchId],
    enabled: canReadPartners,
    queryFn: async () => (await api.get<{ data: PartnerItem[] }>('/partners')).data,
  });

  const areasQuery = useQuery({
    queryKey: ['areas', 'branch', branchId],
    enabled: canReadAreas,
    queryFn: async () => (await api.get<{ data: AreaItem[] }>(`/areas?branchId=${branchId}`)).data,
  });

  const ledgerQuery = useQuery({
    queryKey: ['ledger', 'branch', branchId],
    enabled: canReadLedger,
    queryFn: async () =>
      (await api.get<{ data: JournalItem[] }>(`/ledger/journals?branchId=${branchId}&limit=15`)).data,
  });

  const settingsQuery = useQuery({
    queryKey: ['settings', 'branch', branchId],
    enabled: canReadSettings,
    queryFn: async () => (await api.get<{ data: BranchSettingItem[] }>(`/settings/branch/${branchId}`)).data,
  });

  const auditQuery = useQuery({
    queryKey: ['audit', 'branch', branchId],
    enabled: canReadAudit,
    queryFn: async () => (await api.get<{ data: AuditItem[] }>(`/audit?branchId=${branchId}&limit=15`)).data,
  });

  const branch = branchQuery.data;

  const branchStaff = React.useMemo(
    () => (staffQuery.data ?? []).filter((s) => s.branch?.id === branchId),
    [staffQuery.data, branchId],
  );
  const branchPartners = React.useMemo(
    () => (partnersQuery.data ?? []).filter((p) => p.branchId === branchId),
    [partnersQuery.data, branchId],
  );

  function openEdit() {
    if (!branch) return;
    setName(branch.name);
    setCode(branch.code);
    setPhone(branch.phone ?? '');
    setCity(branch.city ?? '');
    setAddress(branch.address ?? '');
    setNotes(branch.notes ?? '');
    setEditOpen(true);
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!branch) return;
    setSaving(true);
    try {
      await api.patch(`/branches/${branch.id}`, {
        name: name.trim(),
        ...(branch.code === 'HQ' ? {} : { code: code.trim() }),
        phone: phone.trim() || null,
        city: city.trim() || null,
        address: address.trim() || null,
        notes: notes.trim() || null,
      });
      toast.push('Branch updated.', 'success');
      setEditOpen(false);
      await qc.invalidateQueries({ queryKey: ['branch', branchId] });
      await qc.invalidateQueries({ queryKey: ['branches'] });
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update branch.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus() {
    if (!branch) return;
    const next = branch.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (next === 'INACTIVE' && !window.confirm(`Pause branch "${branch.name}"?`)) return;
    try {
      await api.patch(`/branches/${branch.id}`, { status: next });
      toast.push(next === 'ACTIVE' ? 'Branch activated.' : 'Branch paused.', 'success');
      await qc.invalidateQueries({ queryKey: ['branch', branchId] });
      await qc.invalidateQueries({ queryKey: ['branches'] });
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update branch status.', 'error');
    }
  }

  if (branchQuery.isLoading) {
    return <Card>Loading branch details…</Card>;
  }
  if (branchQuery.isError || !branch) {
    return (
      <ErrorState
        message="Could not load this branch."
        onRetry={() => void branchQuery.refetch()}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <Link href="/branches" style={{ fontSize: 13, color: 'var(--isp-muted)', textDecoration: 'none' }}>
            ← Back to Branches
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0 }}>{branch.name}</h1>
            <Badge tone="neutral">{branch.code}</Badge>
            <Badge tone={branch.status === 'ACTIVE' ? 'success' : 'neutral'}>
              {branch.status === 'ACTIVE' ? 'Active' : 'Paused'}
            </Badge>
          </div>
        </div>
        {canUpdate ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={openEdit}>
              Edit details
            </Button>
            {branch.code !== 'HQ' ? (
              <Button type="button" variant="ghost" onClick={() => void toggleStatus()}>
                {branch.status === 'ACTIVE' ? 'Pause branch' : 'Activate branch'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="isp-grid">
        <Card>
          <div className="isp-detail-label">Staff</div>
          <div className="isp-kpi-value">{branch.staffCount ?? branchStaff.length}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Partners</div>
          <div className="isp-kpi-value">{branch.partnerCount ?? branchPartners.length}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Areas</div>
          <div className="isp-kpi-value">{branch.areaCount ?? areasQuery.data?.length ?? 0}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Customers</div>
          <div className="isp-kpi-value">{branch.subscriberCount ?? 0}</div>
        </Card>
      </div>

      <Card>
        <h2 style={{ marginTop: 0, fontSize: 16 }}>Branch Details</h2>
        <div className="isp-grid">
          <div>
            <div className="isp-detail-label">City</div>
            <div>{branch.city || '—'}</div>
          </div>
          <div>
            <div className="isp-detail-label">Phone</div>
            <div>{branch.phone || '—'}</div>
          </div>
          <div>
            <div className="isp-detail-label">Address</div>
            <div>{branch.address || '—'}</div>
          </div>
          <div>
            <div className="isp-detail-label">Notes</div>
            <div>{branch.notes || '—'}</div>
          </div>
        </div>
      </Card>

      {canReadStaff ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Staff &amp; Branch Managers</h2>
            <Link href="/staff">
              <Button type="button" size="sm" variant="secondary">Manage staff →</Button>
            </Link>
          </div>
          <Table
            storageKey={`branch-staff-${branchId}`}
            loading={staffQuery.isLoading}
            rows={branchStaff}
            emptyText="No staff assigned to this branch yet."
            columns={[
              { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'email', header: 'Email', render: (r) => r.email },
              { key: 'role', header: 'Role', render: (r) => r.roleTemplateCode ?? 'Custom' },
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status}</Badge>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      {canReadPartners ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Partners in This Branch</h2>
            <Link href="/partners/franchises">
              <Button type="button" size="sm" variant="secondary">View partners →</Button>
            </Link>
          </div>
          <Table
            storageKey={`branch-partners-${branchId}`}
            loading={partnersQuery.isLoading}
            rows={branchPartners}
            emptyText="No partners assigned to this branch yet."
            columns={[
              {
                key: 'name',
                header: 'Name',
                render: (r) => (
                  <Link href={`/partners/${r.id}`} style={{ fontWeight: 600, color: 'inherit' }}>
                    {r.name}
                  </Link>
                ),
              },
              { key: 'code', header: 'Code', render: (r) => <Badge tone="neutral">{r.code}</Badge> },
              { key: 'tier', header: 'Level', render: (r) => r.tier.replace('_', ' ') },
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status}</Badge>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      {canReadAreas ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Service Areas</h2>
            <Link href="/areas">
              <Button type="button" size="sm" variant="secondary">Manage areas →</Button>
            </Link>
          </div>
          <Table
            storageKey={`branch-areas-${branchId}`}
            loading={areasQuery.isLoading}
            rows={areasQuery.data ?? []}
            emptyText="No areas assigned to this branch yet."
            columns={[
              { key: 'name', header: 'Area', render: (r) => <strong>{r.name}</strong> },
              { key: 'code', header: 'Code', render: (r) => <Badge tone="neutral">{r.code}</Badge> },
              { key: 'type', header: 'Type', render: (r) => r.areaType },
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status}</Badge>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      {canReadLedger ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16 }}>Branch Accounts (Ledger)</h2>
              <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--isp-muted)' }}>
                Money entries posted strictly under this branch.
              </p>
            </div>
            <Link href="/ledger">
              <Button type="button" size="sm" variant="secondary">Open full ledger →</Button>
            </Link>
          </div>
          <Table
            storageKey={`branch-ledger-${branchId}`}
            loading={ledgerQuery.isLoading}
            rows={ledgerQuery.data ?? []}
            emptyText="No accounting entries recorded for this branch yet."
            columns={[
              { key: 'entryNumber', header: 'Ref', render: (r) => <strong>{r.entryNumber}</strong> },
              { key: 'postingDate', header: 'Date', render: (r) => r.postingDate },
              { key: 'sourceType', header: 'Type', render: (r) => r.sourceType.replace(/_/g, ' ') },
              { key: 'description', header: 'Description', render: (r) => r.description },
              {
                key: 'total',
                header: 'Amount',
                render: (r) => {
                  const total = r.lines.reduce((sum, l) => sum + BigInt(l.debitMinor), 0n);
                  return `${r.currency} ${formatMinor(total)}`;
                },
              },
            ]}
          />
        </Card>
      ) : null}

      {canReadSettings ? (
        <Card>
          <h2 style={{ marginTop: 0, fontSize: 16 }}>Branch Settings</h2>
          <Table
            storageKey={`branch-settings-${branchId}`}
            loading={settingsQuery.isLoading}
            rows={(settingsQuery.data ?? []).map((s) => ({ ...s, id: s.key }))}
            emptyText="Using company default settings."
            columns={[
              { key: 'key', header: 'Setting', render: (r) => r.key },
              { key: 'value', header: 'Value', render: (r) => String(r.value ?? '—') },
              {
                key: 'source',
                header: 'Source',
                render: (r) => (
                  <Badge tone={r.isDefault ? 'neutral' : 'info'}>
                    {r.isDefault ? 'Company default' : 'Branch custom'}
                  </Badge>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      {canReadAudit ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Recent Activity</h2>
            <Link href="/audit">
              <Button type="button" size="sm" variant="secondary">Full activity log →</Button>
            </Link>
          </div>
          <Table
            storageKey={`branch-audit-${branchId}`}
            loading={auditQuery.isLoading}
            rows={auditQuery.data ?? []}
            emptyText="No recent activity recorded for this branch."
            columns={[
              { key: 'when', header: 'When', render: (r) => new Date(r.createdAt).toLocaleString() },
              { key: 'action', header: 'Action', render: (r) => r.action },
              { key: 'resource', header: 'Item', render: (r) => r.resourceType ?? '—' },
              {
                key: 'outcome',
                header: 'Result',
                render: (r) => (
                  <Badge tone={r.outcome === 'SUCCESS' ? 'success' : 'danger'}>
                    {r.outcome === 'SUCCESS' ? 'Done' : 'Blocked'}
                  </Badge>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      <Modal open={editOpen} title={`Edit branch — ${branch.name}`} onClose={() => setEditOpen(false)}>
        <form onSubmit={(e) => void saveEdit(e)}>
          <Input label="Branch name *" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input
            label="Short code *"
            required
            value={code}
            disabled={branch.code === 'HQ'}
            onChange={(e) => setCode(e.target.value)}
          />
          <Input label="City" value={city} onChange={(e) => setCity(e.target.value)} />
          <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Input label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
          <Input label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>Save changes</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function BranchDetailPage() {
  const params = useParams<{ id: string }>();
  return (
    <AppShell>
      {(me) => (
        <BranchDetailContent branchId={params.id} permissions={me.permissions} />
      )}
    </AppShell>
  );
}
