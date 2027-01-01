'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

interface BranchRow {
  id: string;
  name: string;
  code: string;
  status: string;
  createdAt: string;
}

interface PartnerRef {
  id: string;
  branchId: string | null;
}

interface StaffRef {
  membershipId: string;
  branch: { id: string } | null;
}

interface SubRef {
  id: string;
  branchId?: string | null;
}

function BranchesContent({ canCreate, canUpdate }: { canCreate: boolean; canUpdate: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BranchRow | null>(null);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const query = useQuery({
    queryKey: ['branches'],
    queryFn: async () => (await api.get<{ data: BranchRow[] }>('/branches')).data,
  });
  const partnersQuery = useQuery({
    queryKey: ['partners', 'for-branches'],
    queryFn: async () => (await api.get<{ data: PartnerRef[] }>('/partners')).data,
  });
  const staffQuery = useQuery({
    queryKey: ['staff', 'for-branches'],
    queryFn: async () => (await api.get<{ data: StaffRef[] }>('/staff')).data,
  });
  const subsQuery = useQuery({
    queryKey: ['subscribers', 'for-branches'],
    queryFn: async () => (await api.get<{ data: SubRef[] }>('/subscribers')).data,
  });

  const branches = React.useMemo(() => query.data ?? [], [query.data]);
  const partnersByBranch = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const p of partnersQuery.data ?? []) {
      if (p.branchId) map.set(p.branchId, (map.get(p.branchId) ?? 0) + 1);
    }
    return map;
  }, [partnersQuery.data]);
  const staffByBranch = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const s of staffQuery.data ?? []) {
      if (s.branch?.id) map.set(s.branch.id, (map.get(s.branch.id) ?? 0) + 1);
    }
    return map;
  }, [staffQuery.data]);
  const subsByBranch = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const s of subsQuery.data ?? []) {
      if (s.branchId) map.set(s.branchId, (map.get(s.branchId) ?? 0) + 1);
    }
    return map;
  }, [subsQuery.data]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.name.toLowerCase().includes(q) || b.code.toLowerCase().includes(q));
  }, [branches, search]);

  const activeCount = branches.filter((b) => b.status === 'ACTIVE').length;
  const assignedPartners = (partnersQuery.data ?? []).filter((p) => Boolean(p.branchId)).length;
  const assignedStaff = (staffQuery.data ?? []).filter((s) => Boolean(s.branch?.id)).length;

  function openCreate() {
    setEditing(null);
    setName('');
    setCode('');
    setOpen(true);
  }

  function openEdit(branch: BranchRow) {
    setEditing(branch);
    setName(branch.name);
    setCode(branch.code);
    setOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/branches/${editing.id}`, { name: name.trim(), code: code.trim() });
        toast.push('Branch updated.', 'success');
      } else {
        await api.post('/branches', { name: name.trim(), code: code.trim() });
        toast.push('Branch added.', 'success');
      }
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['branches'] });
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not save branch.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(branch: BranchRow) {
    const next = branch.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (next === 'INACTIVE' && !window.confirm(`Pause branch "${branch.name}"?`)) return;
    try {
      await api.patch(`/branches/${branch.id}`, { status: next });
      await qc.invalidateQueries({ queryKey: ['branches'] });
      toast.push(next === 'ACTIVE' ? 'Branch activated.' : 'Branch paused.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update branch.', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0 }}>Branches</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Manage offices and regions, and see how many partners, staff, and customers belong to each.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/areas">
            <Button type="button" variant="secondary">Manage areas →</Button>
          </Link>
          <Link href="/partners/franchises">
            <Button type="button" variant="secondary">Partners</Button>
          </Link>
          {canCreate ? (
            <Button type="button" onClick={openCreate}>
              + Add branch
            </Button>
          ) : null}
        </div>
      </div>

      <div className="isp-grid" style={{ marginBottom: 18 }}>
        <Card>
          <div className="isp-detail-label">Total branches</div>
          <div className="isp-kpi-value">{branches.length}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Active</div>
          <div className="isp-kpi-value" style={{ color: 'var(--isp-success)' }}>{activeCount}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Assigned partners</div>
          <div className="isp-kpi-value">{assignedPartners}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Assigned staff</div>
          <div className="isp-kpi-value">{assignedStaff}</div>
        </Card>
      </div>

      <Card className="">
        <div style={{ maxWidth: 340, marginBottom: 14 }}>
          <Input
            label="Search branches"
            placeholder="Name or code…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {query.isError ? (
          <ErrorState message="Could not load branches." onRetry={() => void query.refetch()} />
        ) : (
          <Table
            storageKey="branches"
            loading={query.isLoading}
            rows={filtered}
            emptyText="No branches added yet."
            columns={[
              { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'code', header: 'Code', render: (r) => <Badge tone="neutral">{r.code}</Badge> },
              { key: 'partners', header: 'Partners', render: (r) => partnersByBranch.get(r.id) ?? 0 },
              { key: 'staff', header: 'Staff', render: (r) => staffByBranch.get(r.id) ?? 0 },
              { key: 'customers', header: 'Customers', render: (r) => subsByBranch.get(r.id) ?? 0 },
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>
                    {r.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                  </Badge>
                ),
              },
              { key: 'created', header: 'Created', render: (r) => new Date(r.createdAt).toLocaleDateString() },
              ...(canUpdate
                ? [
                    {
                      key: 'actions',
                      header: 'Actions',
                      render: (r: BranchRow) => (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <Button type="button" size="sm" variant="secondary" onClick={() => openEdit(r)}>
                            Edit
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => void toggleStatus(r)}>
                            {r.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                          </Button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>

      <Modal open={open} title={editing ? `Edit branch — ${editing.name}` : 'Add branch'} onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleSubmit(e)}>
          <Input label="Branch name *" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input
            label="Short code *"
            required
            placeholder="NORTH-1"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>{editing ? 'Save changes' : 'Add branch'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function BranchesPage() {
  return (
    <AppShell>
      {(me) => (
        <BranchesContent
          canCreate={me.permissions.includes('organization.branch.create')}
          canUpdate={me.permissions.includes('organization.branch.update')}
        />
      )}
    </AppShell>
  );
}
