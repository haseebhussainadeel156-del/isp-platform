'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface BulkJobRow {
  id: string;
  jobType: string;
  status: string;
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  cancelledCount: number;
  createdAt: string;
}

function BulkJobsContent({
  canSuspend,
  canTerminate,
  canUpdate,
}: {
  canSuspend: boolean;
  canTerminate: boolean;
  canUpdate: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const canRunType = (type: string) =>
    type === 'BULK_SUSPEND' ? canSuspend : type === 'BULK_TERMINATE' ? canTerminate : canUpdate;
  const [jobType, setJobType] = React.useState(canSuspend ? 'BULK_SUSPEND' : canTerminate ? 'BULK_TERMINATE' : 'BULK_OWNER_CHANGE');
  const [statusFilter, setStatusFilter] = React.useState('ACTIVE');

  const query = useQuery({
    queryKey: ['bulk-jobs'],
    queryFn: async () => (await api.get<{ data: BulkJobRow[] }>('/bulk-jobs')).data,
  });

  async function handlePreview(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = (
        await api.post<{ data: BulkJobRow }>('/bulk-jobs/preview', {
          jobType,
          filter: { status: statusFilter || undefined },
        })
      ).data;
      await qc.invalidateQueries({ queryKey: ['bulk-jobs'] });
      toast.push(`Preview created: ${res.totalCount} subscriber(s) matched.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Preview failed', 'error');
    }
  }

  async function handleRun(job: BulkJobRow) {
    if (
      (job.jobType === 'BULK_TERMINATE' || job.jobType === 'BULK_SUSPEND') &&
      !window.confirm(`Execute ${job.jobType} on ${job.totalCount} subscriber(s)?`)
    ) {
      return;
    }
    try {
      await api.post(`/bulk-jobs/${job.id}/run`, { batchSize: 50 });
      await qc.invalidateQueries({ queryKey: ['bulk-jobs'] });
      toast.push('Bulk job executed.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Run failed', 'error');
    }
  }

  async function handleCancel(id: string) {
    if (!window.confirm('Cancel remaining pending items in this bulk job?')) return;
    try {
      await api.post(`/bulk-jobs/${id}/cancel`);
      await qc.invalidateQueries({ queryKey: ['bulk-jobs'] });
      toast.push('Remaining items cancelled.', 'info');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Cancel failed', 'error');
    }
  }

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.bulkJobs.title}</h1>
      <Card>
        <form onSubmit={(e) => void handlePreview(e)} style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
          <Select
            label="Operation"
            value={jobType}
            onChange={(e) => setJobType(e.target.value)}
            options={[
              ...(canSuspend ? [{ value: 'BULK_SUSPEND', label: 'Bulk Suspend' }] : []),
              ...(canTerminate ? [{ value: 'BULK_TERMINATE', label: 'Bulk Terminate' }] : []),
            ]}
          />
          <Select
            label="Target Status Filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: 'ACTIVE', label: 'Active' },
              { value: 'PROSPECT', label: 'Prospect' },
              { value: 'SUSPENDED', label: 'Suspended' },
            ]}
          />
          <Button type="submit" disabled={!canSuspend && !canTerminate}>
            Preview Affected Count
          </Button>
        </form>
      </Card>

      <div style={{ marginTop: 14 }}>
        <Table
          loading={query.isLoading}
          rows={query.data ?? []}
          emptyText="No bulk jobs yet."
          columns={[
            { key: 'type', header: 'Type', render: (j) => j.jobType },
            {
              key: 'status',
              header: 'Status',
              render: (j) => (
                <Badge tone={j.status === 'COMPLETED' ? 'success' : j.status === 'PARTIAL' ? 'warning' : 'info'}>
                  {j.status}
                </Badge>
              ),
            },
            {
              key: 'counts',
              header: 'Results',
              render: (j) => `${j.succeededCount} ok / ${j.failedCount} fail / ${j.cancelledCount} cancel (of ${j.totalCount})`,
            },
            {
              key: 'act',
              header: '',
              render: (j) => (
                <div style={{ display: 'flex', gap: 6 }}>
                  {j.status === 'PREVIEW' && canRunType(j.jobType) ? (
                    <Button type="button" size="sm" onClick={() => void handleRun(j)}>
                      Run
                    </Button>
                  ) : null}
                  {(j.status === 'PREVIEW' || j.status === 'RUNNING') && canRunType(j.jobType) ? (
                    <Button type="button" size="sm" variant="danger" onClick={() => void handleCancel(j.id)}>
                      Cancel
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

export default function BulkJobsPage() {
  return (
    <AppShell>
      {(me) => (
        <BulkJobsContent
          canSuspend={me.permissions.includes('subscriber.service.suspend')}
          canTerminate={me.permissions.includes('subscriber.subscriber.terminate')}
          canUpdate={me.permissions.includes('subscriber.subscriber.update')}
        />
      )}
    </AppShell>
  );
}
