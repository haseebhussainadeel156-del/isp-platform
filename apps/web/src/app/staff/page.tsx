'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface StaffRow {
  membershipId: string;
  email: string;
  name: string;
  status: string;
  roleTemplateCode: string | null;
  branch: { id: string; name: string; code: string } | null;
  permissions: string[];
}

interface PermissionItem {
  code: string;
  family: string;
  label: string;
  assignable: boolean;
  reason: string | null;
}

interface TemplateItem {
  code: string;
  name: string;
  assignablePermissions: string[];
  clampedPermissions: string[];
}

function StaffContent({ canInvite, canDisable }: { canInvite: boolean; canDisable: boolean }) {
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
  const [mode, setMode] = React.useState<'template' | 'custom'>('template');
  const [templateCode, setTemplateCode] = React.useState('cashier');
  const [selectedPerms, setSelectedPerms] = React.useState<string[]>([]);

  const staffQuery = useQuery({
    queryKey: ['staff'],
    queryFn: async () => (await api.get<{ data: StaffRow[] }>('/staff')).data,
  });

  const permsQuery = useQuery({
    queryKey: ['permissions'],
    queryFn: async () => (await api.get<{ data: PermissionItem[] }>('/permissions')).data,
    enabled: inviteOpen,
  });

  const templatesQuery = useQuery({
    queryKey: ['role-templates'],
    queryFn: async () => (await api.get<{ data: TemplateItem[] }>('/role-templates')).data,
    enabled: inviteOpen,
  });

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    try {
      const base = {
        email,
        name,
        ...(password.trim() ? { password: password.trim() } : {}),
      };
      const payload =
        mode === 'template' ? { ...base, roleTemplateCode: templateCode } : { ...base, permissions: selectedPerms };
      const res = await api.post<{ data: { email: string; status: string; inviteUrl: string | null } }>(
        '/staff',
        payload,
      );
      setCreatedStaff(res.data);
      setEmail('');
      setName('');
      setPassword('');
      setSelectedPerms([]);
      await qc.invalidateQueries({ queryKey: ['staff'] });
      toast.push(res.data.status === 'ACTIVE' ? 'Staff account created.' : 'Staff invitation created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Invite failed', 'error');
    }
  }

  async function handleDisable(membershipId: string) {
    try {
      await api.post(`/staff/${membershipId}/disable`, {});
      await qc.invalidateQueries({ queryKey: ['staff'] });
      toast.push('Staff member disabled immediately.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Disable failed', 'error');
    }
  }

  function togglePerm(code: string) {
    setSelectedPerms((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.staff.title}</h1>
        {canInvite ? (
          <Button
            type="button"
            onClick={() => {
              setCreatedStaff(null);
              setInviteOpen(true);
            }}
          >
            {t.staff.invite}
          </Button>
        ) : null}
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
            { key: 'role', header: 'Template', render: (r) => r.roleTemplateCode ?? 'custom' },
            { key: 'branch', header: 'Branch', render: (r) => r.branch?.name ?? 'All branches' },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <Badge tone={r.status === 'ACTIVE' ? 'success' : r.status === 'INVITED' ? 'warning' : 'danger'}>
                  {r.status}
                </Badge>
              ),
            },
            {
              key: 'actions',
              header: '',
              render: (r) =>
                canDisable && r.status !== 'DISABLED' ? (
                  <Button type="button" variant="danger" size="sm" onClick={() => void handleDisable(r.membershipId)}>
                    {t.staff.disable}
                  </Button>
                ) : null,
            },
          ]}
        />
      )}

      <Modal open={inviteOpen} title="Add Staff Member" onClose={() => setInviteOpen(false)}>
        {createdStaff ? (
          <div>
            {createdStaff.status === 'ACTIVE' ? (
              <p>
                Staff account <strong>{createdStaff.email}</strong> is active immediately (no SMTP needed). They can
                sign in right away with the password you set.
              </p>
            ) : (
              <div>
                <p>Invitation created! Share this link to verify contact & set password:</p>
                <code
                  style={{
                    display: 'block',
                    padding: 10,
                    background: 'var(--isp-surface-subtle)',
                    wordBreak: 'break-all',
                  }}
                >
                  {createdStaff.inviteUrl ?? 'Invite token hidden by EXPOSE_INVITE_TOKEN=false'}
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
            <Input label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input
              label="Password (min 10 chars — no SMTP needed)"
              type="password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Select
              label="Grant mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'template' | 'custom')}
              options={[
                { value: 'template', label: 'Role template (clamped to my ceiling)' },
                { value: 'custom', label: 'Custom permissions (ceiling-aware picker)' },
              ]}
            />
            {mode === 'template' ? (
              <Select
                label="Role template"
                value={templateCode}
                onChange={(e) => setTemplateCode(e.target.value)}
                options={(templatesQuery.data ?? []).map((tpl) => ({
                  value: tpl.code,
                  label: `${tpl.name} (${tpl.assignablePermissions.length} assignable${tpl.clampedPermissions.length ? `, ${tpl.clampedPermissions.length} clamped` : ''})`,
                }))}
              />
            ) : (
              <div
                style={{
                  maxHeight: 220,
                  overflowY: 'auto',
                  border: '1px solid var(--isp-border)',
                  borderRadius: 8,
                  padding: 10,
                  marginBottom: 12,
                }}
              >
                {(permsQuery.data ?? []).map((p) => (
                  <label
                    key={p.code}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '4px 0',
                      opacity: p.assignable ? 1 : 0.45,
                      cursor: p.assignable ? 'pointer' : 'not-allowed',
                    }}
                    title={p.assignable ? p.code : 'Exceeds your permission ceiling'}
                  >
                    <input
                      type="checkbox"
                      disabled={!p.assignable}
                      checked={selectedPerms.includes(p.code)}
                      onChange={() => togglePerm(p.code)}
                    />
                    <span style={{ fontSize: 12 }}>
                      <strong>{p.label}</strong> <span style={{ color: 'var(--isp-muted)' }}>({p.code})</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="secondary" onClick={() => setInviteOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button type="submit">{t.staff.invite}</Button>
            </div>
          </form>
        )}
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
          canDisable={me.permissions.includes('identity.user.disable')}
        />
      )}
    </AppShell>
  );
}
