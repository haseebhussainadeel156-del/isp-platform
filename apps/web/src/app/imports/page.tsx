'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { API_BASE_URL, api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface ImportJobRow {
  id: string;
  filename: string;
  status: string;
  duplicatePolicy: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  importedRows: number;
  failedRows: number;
}

interface ExportJobRow {
  id: string;
  rowCount: number;
  status: string;
  expiresAt: string;
  downloadCount: number;
}

function ImportsContent() {
  const qc = useQueryClient();
  const toast = useToast();
  const [csvContent, setCsvContent] = React.useState(
    'display_name,type,phone,email,billing_type\nAlice Khan,INDIVIDUAL,+923001112233,alice@example.com,PREPAID\n',
  );
  const [duplicatePolicy, setDuplicatePolicy] = React.useState('REJECT');

  const importsQuery = useQuery({
    queryKey: ['imports'],
    queryFn: async () => (await api.get<{ data: ImportJobRow[] }>('/imports')).data,
  });
  const exportsQuery = useQuery({
    queryKey: ['exports'],
    queryFn: async () => (await api.get<{ data: ExportJobRow[] }>('/exports')).data,
  });

  async function handleValidate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = (
        await api.post<{ data: ImportJobRow }>('/imports/validate', {
          filename: 'subscribers.csv',
          csvContent,
          duplicatePolicy,
        })
      ).data;
      await qc.invalidateQueries({ queryKey: ['imports'] });
      toast.push(`Validated: ${res.validRows} valid, ${res.invalidRows} invalid.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Validation failed', 'error');
    }
  }

  async function handleExport() {
    try {
      await api.post('/exports/subscribers', { ttlHours: 24 });
      await qc.invalidateQueries({ queryKey: ['exports'] });
      toast.push('Export created (24h expiry).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.imports.title}</h1>
        <Button type="button" variant="secondary" onClick={() => void handleExport()}>
          Generate Scoped CSV Export
        </Button>
      </div>

      <Card>
        <form onSubmit={(e) => void handleValidate(e)}>
          <Select
            label="Duplicate Policy"
            value={duplicatePolicy}
            onChange={(e) => setDuplicatePolicy(e.target.value)}
            options={[
              { value: 'REJECT', label: 'Reject duplicates' },
              { value: 'SKIP', label: 'Skip duplicates' },
              { value: 'UPDATE', label: 'Update existing' },
            ]}
          />
          <label className="isp-label" htmlFor="csv-input">
            CSV Data (v1 template)
          </label>
          <textarea
            id="csv-input"
            className="isp-input"
            rows={5}
            value={csvContent}
            onChange={(e) => setCsvContent(e.target.value)}
          />
          <div style={{ marginTop: 10 }}>
            <Button type="submit">Validate Dry Run</Button>
          </div>
        </form>
      </Card>

      <div style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16 }}>Import Jobs</h2>
        <Table
          loading={importsQuery.isLoading}
          rows={importsQuery.data ?? []}
          emptyText="No import jobs yet."
          columns={[
            { key: 'file', header: 'File', render: (j) => j.filename },
            { key: 'policy', header: 'Policy', render: (j) => j.duplicatePolicy },
            { key: 'status', header: 'Status', render: (j) => <Badge tone="info">{j.status}</Badge> },
            {
              key: 'counts',
              header: 'Counts',
              render: (j) => `${j.validRows} valid / ${j.invalidRows} invalid / ${j.importedRows} imported / ${j.failedRows} failed`,
            },
            {
              key: 'act',
              header: '',
              render: (j) =>
                j.status === 'VALIDATED' ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.post(`/imports/${j.id}/execute`, { batchSize: 100 });
                        await qc.invalidateQueries({ queryKey: ['imports'] });
                        toast.push('Import executed.', 'success');
                      } catch (err) {
                        toast.push(err instanceof Error ? err.message : 'Import execution failed', 'error');
                      }
                    }}
                  >
                    Execute
                  </Button>
                ) : j.failedRows > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await api.post(`/imports/${j.id}/retry-failed`, { batchSize: 100 });
                        await qc.invalidateQueries({ queryKey: ['imports'] });
                        toast.push('Retried failed rows.', 'info');
                      } catch (err) {
                        toast.push(err instanceof Error ? err.message : 'Retry failed', 'error');
                      }
                    }}
                  >
                    Retry Failed
                  </Button>
                ) : null,
            },
          ]}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16 }}>Expiring Exports</h2>
        <Table
          loading={exportsQuery.isLoading}
          rows={exportsQuery.data ?? []}
          emptyText="No exports generated yet."
          columns={[
            { key: 'rows', header: 'Rows', render: (x) => x.rowCount },
            { key: 'status', header: 'Status', render: (x) => <Badge tone="success">{x.status}</Badge> },
            { key: 'exp', header: 'Expires', render: (x) => new Date(x.expiresAt).toLocaleString() },
            {
              key: 'dl',
              header: '',
              render: (x) => (
                <a href={`${API_BASE_URL}/exports/${x.id}/download`} target="_blank" rel="noreferrer">
                  Download CSV
                </a>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

export default function ImportsPage() {
  return <AppShell>{() => <ImportsContent />}</AppShell>;
}
