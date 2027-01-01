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
}

function BranchesContent({ canCreate, canUpdate }: { canCreate: boolean; canUpdate: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BranchRow | null>(null);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [city, setCity] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const query = useQuery({
    queryKey: ['branches'],
    queryFn: async () => (await api.get<{ data: BranchRow[] }>('/branches?limit=100')).data,
  });

  const branches = React.useMemo(() => query.data ?? [], [query.data]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return branches.filter((b) => {
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        (b.city ?? '').toLowerCase().includes(q)
      );
    });
  }, [branches, search, statusFilter]);

  const activeCount = branches.filter((b) => b.status === 'ACTIVE').length;
  const totalPartners = branches.reduce((sum, b) => sum + (b.partnerCount ?? 0), 0);
  const totalStaff = branches.reduce((sum, b) => sum + (b.staffCount ?? 0), 0);
  const totalAreas = branches.reduce((sum, b) => sum + (b.areaCount ?? 0), 0);

  function openCreate() {
    setEditing(null);
    setName('');
    setCode('');
    setPhone('');
    setCity('');
    setAddress('');
    setNotes('');
    setOpen(true);
  }

  function openEdit(branch: BranchRow) {
    setEditing(branch);
    setName(branch.name);
    setCode(branch.code);
    setPhone(branch.phone ?? '');
    setCity(branch.city ?? '');
    setAddress(branch.address ?? '');
    setNotes(branch.notes ?? '');
    setOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        ...(editing?.code === 'HQ' ? {} : { code: code.trim() }),
        phone: phone.trim() || null,
        city: city.trim() || null,
        address: address.trim() || null,
        notes: notes.trim() || null,
      };
      if (editing) {
        await api.patch(`/branches/${editing.id}`, payload);
        toast.push('Branch updated.', 'success');
      } else {
        await api.post('/branches', { ...payload, code: code.trim() });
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
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: 18,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <h1 style={{ margin: 0 }}>Branches</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Manage offices and regions, and see how many staff, partners, areas, and customers belong to each.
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
          <div className="isp-detail-label">Active branches</div>
          <div className="isp-kpi-value" style={{ color: 'var(--isp-success)' }}>
            {activeCount} / {branches.length}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">Staff assigned</div>
          <div className="isp-kpi-value">{totalStaff}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Partners assigned</div>
          <div className="isp-kpi-value">{totalPartners}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Areas linked</div>
          <div className="isp-kpi-value">{totalAreas}</div>
        </Card>
      </div>

      <Card className="">
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
          <div style={{ flex: '1 1 260px', maxWidth: 340 }}>
            <Input
              label="Search branches"
              placeholder="Name, code, or city…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 6, paddingBottom: 12 }}>
            {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map((s) => (
              <Button
                key={s}
                type="button"
                size="sm"
                variant={statusFilter === s ? 'primary' : 'secondary'}
                onClick={() => setStatusFilter(s)}
              >
                {s === 'ALL' ? 'All' : s === 'ACTIVE' ? 'Active' : 'Paused'}
              </Button>
            ))}
          </div>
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
              {
                key: 'name',
                header: 'Name',
                render: (r) => (
                  <Link href={`/branches/${r.id}`} style={{ fontWeight: 600, color: 'inherit', textDecoration: 'none' }}>
                    {r.name}
                    {r.city ? (
                      <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--isp-muted)' }}>{r.city}</div>
                    ) : null}
                  </Link>
                ),
              },
              { key: 'code', header: 'Code', render: (r) => <Badge tone="neutral">{r.code}</Badge> },
              { key: 'staff', header: 'Staff', render: (r) => r.staffCount ?? 0 },
              { key: 'partners', header: 'Partners', render: (r) => r.partnerCount ?? 0 },
              { key: 'areas', header: 'Areas', render: (r) => r.areaCount ?? 0 },
              { key: 'customers', header: 'Customers', render: (r) => r.subscriberCount ?? 0 },
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>
                    {r.status === 'ACTIVE' ? 'Active' : 'Paused'}
                  </Badge>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                render: (r: BranchRow) => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Link href={`/branches/${r.id}`}>
                      <Button type="button" size="sm" variant="secondary">
                        View
                      </Button>
                    </Link>
                    {canUpdate ? (
                      <>
                        <Button type="button" size="sm" variant="secondary" onClick={() => openEdit(r)}>
                          Edit
                        </Button>
                        {r.code !== 'HQ' ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => void toggleStatus(r)}>
                            {r.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ),
              },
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
            disabled={editing?.code === 'HQ'}
            onChange={(e) => setCode(e.target.value)}
          />
          {editing?.code === 'HQ' ? (
            <p style={{ margin: '-8px 0 12px', fontSize: 12, color: 'var(--isp-muted)' }}>
              The head office code (HQ) stays fixed.
            </p>
          ) : null}
          <Input label="City" placeholder="e.g. Lahore" value={city} onChange={(e) => setCity(e.target.value)} />
          <Input label="Phone" placeholder="Office phone number" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Input label="Address" placeholder="Street address" value={address} onChange={(e) => setAddress(e.target.value)} />
          <Input label="Notes" placeholder="Optional notes about this office" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editing ? 'Save changes' : 'Add branch'}
            </Button>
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
