'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PermissionPicker, type PermissionItem } from '@/components/PermissionPicker';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface StaffRow {
  membershipId: string;
  userId?: string;
  email: string;
  name: string;
  status: string;
  roleTemplateCode: string | null;
  branch: { id: string; name: string; code: string } | null;
  permissions: string[];
}

interface TemplateItem {
  code: string;
  name: string;
  assignablePermissions: string[];
  clampedPermissions: string[];
}

function StaffContent({
  canInvite,
  canUpdate,
  canDisable,
}: {
  canInvite: boolean;
  canUpdate: boolean;
  canDisable: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();

  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [createdStaff, setCreatedStaff] = React.useState<{
    email: string;
    status: string;
    inviteUrl: string | null;
  } | null>(null);
  const [email, setEmail] = React.useState('');
  const [name, setName] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [branchId, setBranchId] = React.useState('');
  const [templateCode, setTemplateCode] = React.useState('');
  // Everyone except the ISP Owner starts from 0 permissions by default.
  const [selectedPerms, setSelectedPerms] = React.useState<string[]>([]);

  const [editingStaff, setEditingStaff] = React.useState<StaffRow | null>(null);
  const [editPerms, setEditPerms] = React.useState<string[]>([]);
  const [savingEdit, setSavingEdit] = React.useState(false);

  const staffQuery = useQuery({
    queryKey: ['staff'],
    queryFn: async () => (await api.get<{ data: StaffRow[] }>('/staff')).data,
  });

  const permsQuery = useQuery({
    queryKey: ['permissions'],
    queryFn: async () => (await api.get<{ data: PermissionItem[] }>('/permissions')).data,
    enabled: inviteOpen || Boolean(editingStaff),
  });

  const templatesQuery = useQuery({
    queryKey: ['role-templates'],
    queryFn: async () => (await api.get<{ data: TemplateItem[] }>('/role-templates')).data,
    enabled: inviteOpen,
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-staff'],
    queryFn: async () => (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/branches')).data,
    enabled: inviteOpen,
  });

  function applyTemplate(code: string) {
    setTemplateCode(code);
    if (!code) {
      setSelectedPerms([]);
      return;
    }
    const tpl = (templatesQuery.data ?? []).find((x) => x.code === code);
    setSelectedPerms(tpl ? [...tpl.assignablePermissions] : []);
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        email,
        name,
        ...(password.trim() ? { password: password.trim() } : {}),
        ...(branchId ? { branchId } : {}),
        permissions: selectedPerms,
      };
      const res = await api.post<{ data: { email: string; status: string; inviteUrl: string | null } }>(
        '/staff',
        payload,
      );
      setCreatedStaff(res.data);
      setEmail('');
      setName('');
      setPassword('');
      setBranchId('');
      setTemplateCode('');
      setSelectedPerms([]);
      await qc.invalidateQueries({ queryKey: ['staff'] });
      toast.push(res.data.status === 'ACTIVE' ? 'Staff account created.' : 'Invitation created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not create account.', 'error');
    }
  }

  async function handleSavePermissions(e: React.FormEvent) {
    e.preventDefault();
    if (!editingStaff) return;
    setSavingEdit(true);
    try {
      await api.patch(`/staff/${editingStaff.membershipId}`, {
        permissions: editPerms,
      });
      setEditingStaff(null);
      await qc.invalidateQueries({ queryKey: ['staff'] });
      toast.push('Permissions updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update permissions.', 'error');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDisable(membershipId: string) {
    try {
      await api.post(`/staff/${membershipId}/disable`, {});
      await qc.invalidateQueries({ queryKey: ['staff'] });
      toast.push('Access disabled immediately.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not disable account.', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>{t.staff.title}</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-text-muted)' }}>
            New staff and partner logins start with zero permissions. Turn on View for each section you want them to see, then pick actions.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/roles">
            <Button type="button" variant="secondary">Role templates</Button>
          </Link>
          {canInvite ? (
            <Button
              type="button"
              onClick={() => {
                setCreatedStaff(null);
                setTemplateCode('');
                setBranchId('');
                setSelectedPerms([]);
                setInviteOpen(true);
              }}
            >
              {t.staff.invite}
            </Button>
          ) : null}
        </div>
      </div>

      {staffQuery.isError ? (
        <ErrorState message="Could not load staff." onRetry={() => void staffQuery.refetch()} />
      ) : (
        <Table
          loading={staffQuery.isLoading}
          rows={staffQuery.data ?? []}
          emptyText="No staff found."
          columns={[
            { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
            { key: 'email', header: 'Email', render: (r) => r.email },
            {
              key: 'perms',
              header: 'Access',
              render: (r) =>
                r.roleTemplateCode === 'isp_owner' ? (
                  <Badge tone="success">Full Owner Access</Badge>
                ) : (
                  <Badge tone={r.permissions.length > 0 ? 'info' : 'neutral'}>
                    {r.permissions.length} permission{r.permissions.length === 1 ? '' : 's'}
                  </Badge>
                ),
            },
            { key: 'branch', header: 'Branch', render: (r) => r.branch?.name ?? 'All branches' },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <Badge tone={r.status === 'ACTIVE' ? 'success' : r.status === 'INVITED' ? 'warning' : 'danger'}>
                  {r.status === 'ACTIVE' ? 'Active' : r.status === 'INVITED' ? 'Invited' : 'Disabled'}
                </Badge>
              ),
            },
            {
              key: 'actions',
              header: 'Actions',
              render: (r) => (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {canUpdate && r.roleTemplateCode !== 'isp_owner' && r.status !== 'DISABLED' ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setEditingStaff(r);
                        setEditPerms([...(r.permissions ?? [])]);
                      }}
                    >
                      Permissions
                    </Button>
                  ) : null}
                  {canDisable && r.status !== 'DISABLED' && r.roleTemplateCode !== 'isp_owner' ? (
                    <Button type="button" variant="danger" size="sm" onClick={() => void handleDisable(r.membershipId)}>
                      {t.staff.disable}
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      )}

      <Modal open={inviteOpen} wide title="Add Staff / Partner Login" onClose={() => setInviteOpen(false)}>
        {createdStaff ? (
          <div>
            {createdStaff.status === 'ACTIVE' ? (
              <p>
                Account <strong>{createdStaff.email}</strong> is active immediately. They can sign in right away with
                the password you set.
              </p>
            ) : (
              <div>
                <p>Invitation created! Share this link to set their password:</p>
                <code
                  style={{
                    display: 'block',
                    padding: 10,
                    background: 'var(--isp-surface-subtle)',
                    wordBreak: 'break-all',
                  }}
                >
                  {createdStaff.inviteUrl ?? 'Invite link hidden by server setting'}
                </code>
              </div>
            )}
            <div style={{ marginTop: 14, textAlign: 'right' }}>
              <Button type="button" onClick={() => setInviteOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleInvite(e)}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Input label="Name *" required value={name} onChange={(e) => setName(e.target.value)} />
              <Input label="Email *" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <Input
                label="Password (optional)"
                type="password"
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Select
                label="Branch (optional)"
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
              <Select
                label="Start from"
                value={templateCode}
                onChange={(e) => applyTemplate(e.target.value)}
                options={[
                  { value: '', label: 'Zero permissions' },
                  ...(templatesQuery.data ?? [])
                    .filter((tpl) => tpl.code !== 'isp_owner')
                    .map((tpl) => ({
                      value: tpl.code,
                      label: `${tpl.name} (quick fill)`,
                    })),
                ]}
              />
            </div>

            <div style={{ fontSize: 12, color: 'var(--isp-text-muted)', marginBottom: 8 }}>
              Turn on a section to let them <strong>see</strong> that page. Then pick which actions they can do inside it.
              Selected: <strong>{selectedPerms.length}</strong> permission{selectedPerms.length === 1 ? '' : 's'}.
            </div>

            <PermissionPicker
              permissions={permsQuery.data ?? []}
              selected={selectedPerms}
              onChange={setSelectedPerms}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="secondary" onClick={() => setInviteOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button type="submit">{t.staff.invite}</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(editingStaff)}
        wide
        title={editingStaff ? `Permissions — ${editingStaff.name}` : ''}
        onClose={() => setEditingStaff(null)}
      >
        <form onSubmit={(e) => void handleSavePermissions(e)}>
          <div style={{ fontSize: 12, color: 'var(--isp-text-muted)', marginBottom: 8 }}>
            Removing access takes effect immediately. Adding new access takes effect the next time they sign in.
            Selected: <strong>{editPerms.length}</strong> permission{editPerms.length === 1 ? '' : 's'}.
          </div>
          <PermissionPicker
            permissions={permsQuery.data ?? []}
            selected={editPerms}
            onChange={setEditPerms}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setEditingStaff(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingEdit}>
              {savingEdit ? 'Saving…' : 'Save Permissions'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function StaffPage() {
  return (
    <AppShell>
      {(me) => (
        <StaffContent
          canInvite={me.permissions.includes('identity.user.invite')}
          canUpdate={me.permissions.includes('identity.user.update')}
          canDisable={me.permissions.includes('identity.user.disable')}
        />
      )}
    </AppShell>
  );
}
