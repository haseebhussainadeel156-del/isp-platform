'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ErrorState, Input, Modal, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

interface BranchRow {
  id: string;
  name: string;
  code: string;
  status: string;
  createdAt: string;
}

function BranchesContent({ canCreate }: { canCreate: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');

  const query = useQuery({
    queryKey: ['branches'],
    queryFn: async () => (await api.get<{ data: BranchRow[] }>('/branches')).data,
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/branches', { name, code });
      setName('');
      setCode('');
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['branches'] });
      toast.push('Branch added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not add branch.', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0 }}>Branches</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Organize offices, regions, and branch-level staff access.
          </p>
        </div>
        {canCreate ? (
          <Button type="button" onClick={() => setOpen(true)}>
            + Add branch
          </Button>
        ) : null}
      </div>

      {query.isError ? (
        <ErrorState message="Could not load branches." onRetry={() => void query.refetch()} />
      ) : (
        <Table
          loading={query.isLoading}
          rows={query.data ?? []}
          emptyText="No branches added yet."
          columns={[
            { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
            { key: 'code', header: 'Code', render: (r) => r.code },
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
          ]}
        />
      )}

      <Modal open={open} title="Add branch" onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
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
            <Button type="submit">Add branch</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function BranchesPage() {
  return (
    <AppShell>
      {(me) => <BranchesContent canCreate={me.permissions.includes('organization.branch.create')} />}
    </AppShell>
  );
}
