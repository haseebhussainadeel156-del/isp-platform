'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface AreaPartnerBadge {
  id: string;
  name: string;
  code: string;
  tier: string;
}

interface AreaNode {
  id: string;
  branchId: string | null;
  parentId: string | null;
  name: string;
  code: string;
  areaType: string;
  sortOrder: number;
  status: string;
  partners?: AreaPartnerBadge[];
  children?: AreaNode[];
}

interface BranchRef {
  id: string;
  name: string;
  code: string;
}

interface AreaGroupRow {
  id: string;
  name: string;
  code: string;
  description: string | null;
  areaIds: string[];
}

interface StaffRow {
  membershipId: string;
  name: string;
  email: string;
  branchId: string | null;
}

function TreeRow({
  node,
  depth,
  canManage,
  branchMap,
  partnersByArea,
  onEdit,
  onDelete,
  onDropMove,
}: {
  node: AreaNode;
  depth: number;
  canManage: boolean;
  branchMap: Map<string, BranchRef>;
  partnersByArea: Map<string, AreaPartnerBadge[]>;
  onEdit: (node: AreaNode) => void;
  onDelete: (node: AreaNode) => void;
  onDropMove: (draggedId: string, targetParentId: string) => void;
}) {
  const branch = node.branchId ? branchMap.get(node.branchId) : null;
  const assignedPartners = partnersByArea.get(node.id) ?? node.partners ?? [];
  return (
    <>
      <div
        draggable={canManage}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', node.id)}
        onDragOver={(e) => {
          if (canManage) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!canManage) return;
          e.preventDefault();
          const draggedId = e.dataTransfer.getData('text/plain');
          if (draggedId && draggedId !== node.id) {
            onDropMove(draggedId, node.id);
          }
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px',
          paddingLeft: 12 + depth * 24,
          borderBottom: '1px solid var(--isp-border)',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone="info">{node.areaType}</Badge>
          <strong>{node.name}</strong>
          <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{node.code}</span>
          {branch ? <Badge tone="neutral">{branch.code}</Badge> : null}
          {assignedPartners.map((p) => (
            <Badge key={p.id} tone="success">
              {p.tier === 'FRANCHISE' ? 'F' : p.tier === 'DEALER' ? 'D' : 'SD'}: {p.name}
            </Badge>
          ))}
          {node.status !== 'ACTIVE' ? <Badge tone="neutral">{node.status}</Badge> : null}
        </div>
        {canManage ? (
          <div style={{ display: 'flex', gap: 6 }}>
            <Button type="button" size="sm" variant="secondary" onClick={() => onEdit(node)}>
              Edit
            </Button>
            <Button type="button" size="sm" variant="danger" onClick={() => onDelete(node)}>
              Delete
            </Button>
          </div>
        ) : null}
      </div>
      {(node.children ?? []).map((child) => (
        <TreeRow
          key={child.id}
          node={child}
          depth={depth + 1}
          canManage={canManage}
          branchMap={branchMap}
          partnersByArea={partnersByArea}
          onEdit={onEdit}
          onDelete={onDelete}
          onDropMove={onDropMove}
        />
      ))}
    </>
  );
}

function AreasContent({
  canManage,
  canReadStaff,
  canReadBranches,
}: {
  canManage: boolean;
  canReadStaff: boolean;
  canReadBranches: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState('tree');
  const [branchFilter, setBranchFilter] = React.useState('');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editNode, setEditNode] = React.useState<AreaNode | null>(null);

  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [areaType, setAreaType] = React.useState('ZONE');
  const [areaBranchId, setAreaBranchId] = React.useState('');
  const [parentId, setParentId] = React.useState('');

  const [groupOpen, setGroupOpen] = React.useState(false);
  const [groupName, setGroupName] = React.useState('');
  const [groupCode, setGroupCode] = React.useState('');
  const [groupDesc, setGroupDesc] = React.useState('');
  const [groupAreaIds, setGroupAreaIds] = React.useState<string[]>([]);

  const [selectedMembershipId, setSelectedMembershipId] = React.useState('');
  const [scopeDraft, setScopeDraft] = React.useState<string[]>([]);

  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-areas'],
    enabled: canReadBranches,
    queryFn: async () => (await api.get<{ data: BranchRef[] }>('/branches?limit=100')).data,
  });
  const flatQuery = useQuery({
    queryKey: ['areas', 'flat', branchFilter],
    queryFn: async () =>
      (await api.get<{ data: AreaNode[] }>(branchFilter ? `/areas?branchId=${branchFilter}` : '/areas')).data,
  });
  const treeQuery = useQuery({
    queryKey: ['areas', 'tree', branchFilter],
    queryFn: async () =>
      (await api.get<{ data: AreaNode[] }>(branchFilter ? `/areas/tree?branchId=${branchFilter}` : '/areas/tree')).data,
  });
  const groupsQuery = useQuery({
    queryKey: ['areas', 'groups'],
    queryFn: async () => (await api.get<{ data: AreaGroupRow[] }>('/areas/groups')).data,
  });
  const staffQuery = useQuery({
    queryKey: ['staff', 'for-areas'],
    enabled: canReadStaff,
    queryFn: async () => (await api.get<{ data: StaffRow[] }>('/staff')).data,
  });
  const scopeQuery = useQuery({
    queryKey: ['areas', 'staff-scope', selectedMembershipId],
    enabled: Boolean(selectedMembershipId),
    queryFn: async () => (await api.get<{ data: { areaIds: string[] } }>(`/areas/staff-scopes/${selectedMembershipId}`)).data,
  });

  React.useEffect(() => {
    if (scopeQuery.data) {
      setScopeDraft(scopeQuery.data.areaIds);
    }
  }, [scopeQuery.data]);

  async function refreshAreas() {
    await qc.invalidateQueries({ queryKey: ['areas'] });
  }

  async function handleCreateArea(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/areas', {
        name,
        code,
        areaType,
        ...(areaBranchId ? { branchId: areaBranchId } : {}),
        parentId: parentId || null,
      });
      setName('');
      setCode('');
      setAreaBranchId('');
      setParentId('');
      setCreateOpen(false);
      await refreshAreas();
      toast.push('Area created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to create area', 'error');
    }
  }

  async function handleUpdateArea(e: React.FormEvent) {
    e.preventDefault();
    if (!editNode) return;
    try {
      await api.patch(`/areas/${editNode.id}`, {
        name,
        areaType,
        ...(areaBranchId ? { branchId: areaBranchId } : {}),
        parentId: parentId || null,
      });
      setEditNode(null);
      await refreshAreas();
      toast.push('Area updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to update area', 'error');
    }
  }

  async function handleDropMove(draggedId: string, targetParentId: string) {
    try {
      await api.patch(`/areas/${draggedId}`, { parentId: targetParentId });
      await refreshAreas();
      toast.push('Area moved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Move blocked', 'error');
    }
  }

  async function handleDeleteArea(node: AreaNode) {
    if (!window.confirm(`Delete area "${node.name}"?`)) return;
    try {
      await api.delete(`/areas/${node.id}`);
      await refreshAreas();
      toast.push(`Deleted "${node.name}".`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Delete blocked', 'error');
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/areas/groups', {
        name: groupName,
        code: groupCode,
        description: groupDesc || null,
        areaIds: groupAreaIds,
      });
      setGroupName('');
      setGroupCode('');
      setGroupDesc('');
      setGroupAreaIds([]);
      setGroupOpen(false);
      await refreshAreas();
      toast.push('Area group created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to create group', 'error');
    }
  }

  async function handleSaveStaffScopes() {
    if (!selectedMembershipId) return;
    try {
      await api.put(`/areas/staff-scopes/${selectedMembershipId}`, { areaIds: scopeDraft });
      await qc.invalidateQueries({ queryKey: ['areas', 'staff-scope', selectedMembershipId] });
      toast.push('Staff area scopes saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save staff scopes', 'error');
    }
  }

  const allAreas = flatQuery.data ?? [];
  const branches = branchesQuery.data ?? [];
  const branchMap = React.useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const partnersByArea = React.useMemo(() => {
    const map = new Map<string, AreaPartnerBadge[]>();
    for (const a of allAreas) {
      if (a.partners && a.partners.length > 0) map.set(a.id, a.partners);
    }
    return map;
  }, [allAreas]);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div>
          <h1 style={{ margin: 0 }}>{t.areas.title}</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Organize neighborhoods, sectors, and area groups. Drag and drop to move areas.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/branches">
            <Button type="button" variant="secondary">← Branches</Button>
          </Link>
          {canManage && tab === 'groups' ? (
            <Button type="button" onClick={() => setGroupOpen(true)}>
              New group
            </Button>
          ) : null}
          {canManage && tab === 'tree' ? (
            <Button
              type="button"
              onClick={() => {
                setName('');
                setCode('');
                setAreaType('ZONE');
                setAreaBranchId(branchFilter || branches[0]?.id || '');
                setParentId('');
                setCreateOpen(true);
              }}
            >
              {t.areas.createArea}
            </Button>
          ) : null}
        </div>
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'tree', label: t.areas.treeTab },
          { id: 'groups', label: t.areas.groupsTab },
          { id: 'scopes', label: t.areas.scopesTab },
        ]}
      />

      {tab === 'tree' ? (
        treeQuery.isError ? (
          <ErrorState message="Could not load areas." onRetry={() => void treeQuery.refetch()} />
        ) : (
          <Card>
            {canReadBranches && branches.length > 0 ? (
              <div style={{ maxWidth: 280, marginBottom: 12 }}>
                <Select
                  label="Filter by branch"
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  options={[
                    { value: '', label: 'All branches' },
                    ...branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
                  ]}
                />
              </div>
            ) : null}
            <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginBottom: 8 }}>
              Drag an area row onto another area to move it. Badges show the branch and assigned partners (F = Franchise, D = Dealer, SD = Sub-Dealer).
            </div>
            {(treeQuery.data ?? []).length === 0 ? (
              <EmptyState message="No areas defined yet. Add a Region or City to begin." />
            ) : (
              (treeQuery.data ?? []).map((root) => (
                <TreeRow
                  key={root.id}
                  node={root}
                  depth={0}
                  canManage={canManage}
                  branchMap={branchMap}
                  partnersByArea={partnersByArea}
                  onEdit={(n) => {
                    setEditNode(n);
                    setName(n.name);
                    setAreaType(n.areaType);
                    setAreaBranchId(n.branchId ?? '');
                    setParentId(n.parentId ?? '');
                  }}
                  onDelete={(n) => void handleDeleteArea(n)}
                  onDropMove={(dragged, target) => void handleDropMove(dragged, target)}
                />
              ))
            )}
          </Card>
        )
      ) : null}

      {tab === 'groups' ? (
        <Table
          loading={groupsQuery.isLoading}
          rows={groupsQuery.data ?? []}
          emptyText="No operational area groups yet."
          columns={[
            { key: 'name', header: 'Name', render: (g) => <strong>{g.name}</strong> },
            { key: 'code', header: 'Code', render: (g) => g.code },
            { key: 'count', header: 'Areas', render: (g) => g.areaIds.length },
            { key: 'desc', header: 'Description', render: (g) => g.description ?? '—' },
            {
              key: 'actions',
              header: '',
              render: (g) =>
                canManage ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      if (!window.confirm(`Delete area group "${g.name}"?`)) return;
                      try {
                        await api.delete(`/areas/groups/${g.id}`);
                        await refreshAreas();
                        toast.push('Group deleted.', 'success');
                      } catch (err) {
                        toast.push(err instanceof Error ? err.message : 'Delete failed', 'error');
                      }
                    }}
                  >
                    Delete
                  </Button>
                ) : null,
            },
          ]}
        />
      ) : null}

      {tab === 'scopes' ? (
        <Card>
          <p style={{ marginTop: 0, color: 'var(--isp-muted)', fontSize: 13 }}>
            Assign specific service areas to staff members.
          </p>
          <Select
            label="Staff member"
            value={selectedMembershipId}
            onChange={(e) => setSelectedMembershipId(e.target.value)}
            options={[
              { value: '', label: 'Select staff member…' },
              ...(staffQuery.data ?? []).map((s) => ({
                value: s.membershipId,
                label: `${s.name} (${s.email})`,
              })),
            ]}
          />
          {selectedMembershipId ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, margin: '12px 0' }}>
                {allAreas.map((a) => {
                  const checked = scopeDraft.includes(a.id);
                  return (
                    <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canManage}
                        onChange={() =>
                          setScopeDraft((prev) =>
                            checked ? prev.filter((id) => id !== a.id) : [...prev, a.id],
                          )
                        }
                      />
                      {a.name} ({a.code})
                    </label>
                  );
                })}
              </div>
              {canManage ? (
                <Button type="button" onClick={() => void handleSaveStaffScopes()}>
                  Save area scopes
                </Button>
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}

      <Modal open={createOpen} title={t.areas.createArea} onClose={() => setCreateOpen(false)}>
        <form onSubmit={(e) => void handleCreateArea(e)}>
          <Input label="Area Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Code" required placeholder="KHI-ZONE-1" value={code} onChange={(e) => setCode(e.target.value)} />
          <Select
            label="Type"
            value={areaType}
            onChange={(e) => setAreaType(e.target.value)}
            options={[
              { value: 'REGION', label: 'Region' },
              { value: 'CITY', label: 'City' },
              { value: 'ZONE', label: 'Zone' },
              { value: 'STREET', label: 'Street' },
              { value: 'OTHER', label: 'Other' },
            ]}
          />
          {canReadBranches && branches.length > 0 ? (
            <Select
              label="Branch"
              value={areaBranchId}
              onChange={(e) => {
                setAreaBranchId(e.target.value);
                setParentId('');
              }}
              options={[
                ...branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
              ]}
            />
          ) : null}
          <Select
            label="Parent Area"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            options={[
              { value: '', label: '(Top-level root)' },
              ...allAreas
                .filter((a) => !areaBranchId || !a.branchId || a.branchId === areaBranchId)
                .map((a) => ({ value: a.id, label: `${a.name} (${a.code})` })),
            ]}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editNode)} title={`Edit ${editNode?.name ?? ''}`} onClose={() => setEditNode(null)}>
        <form onSubmit={(e) => void handleUpdateArea(e)}>
          <Input label="Area Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Select
            label="Type"
            value={areaType}
            onChange={(e) => setAreaType(e.target.value)}
            options={[
              { value: 'REGION', label: 'Region' },
              { value: 'CITY', label: 'City' },
              { value: 'ZONE', label: 'Zone' },
              { value: 'STREET', label: 'Street' },
              { value: 'OTHER', label: 'Other' },
            ]}
          />
          {canReadBranches && branches.length > 0 ? (
            <Select
              label="Branch"
              value={areaBranchId}
              onChange={(e) => {
                setAreaBranchId(e.target.value);
                setParentId('');
              }}
              options={[
                ...branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
              ]}
            />
          ) : null}
          <Select
            label="Parent Area"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            options={[
              { value: '', label: '(Top-level root)' },
              ...allAreas
                .filter((a) => a.id !== editNode?.id && (!areaBranchId || !a.branchId || a.branchId === areaBranchId))
                .map((a) => ({ value: a.id, label: `${a.name} (${a.code})` })),
            ]}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setEditNode(null)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={groupOpen} title="New Area Group" onClose={() => setGroupOpen(false)}>
        <form onSubmit={(e) => void handleCreateGroup(e)}>
          <Input label="Group Name" required value={groupName} onChange={(e) => setGroupName(e.target.value)} />
          <Input label="Code" required value={groupCode} onChange={(e) => setGroupCode(e.target.value)} />
          <Input label="Description" value={groupDesc} onChange={(e) => setGroupDesc(e.target.value)} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {allAreas.map((a) => {
              const checked = groupAreaIds.includes(a.id);
              return (
                <label key={a.id} style={{ fontSize: 13, display: 'flex', gap: 5, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setGroupAreaIds((prev) =>
                        checked ? prev.filter((id) => id !== a.id) : [...prev, a.id],
                      )
                    }
                  />
                  {a.name}
                </label>
              );
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setGroupOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function AreasPage() {
  return (
    <AppShell>
      {(me) => (
        <AreasContent
          canManage={me.permissions.includes('organization.area.manage')}
          canReadStaff={me.permissions.includes('identity.user.read')}
          canReadBranches={me.permissions.includes('organization.branch.read')}
        />
      )}
    </AppShell>
  );
}
