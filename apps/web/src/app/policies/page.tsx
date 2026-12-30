'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface PolicyVersionRow {
  id: string;
  versionNumber: number;
  state: string;
  previewDigest: string | null;
  previewSnapshot: {
    targetVendor?: string;
    wouldSend?: Array<{ vendor: string; attribute: string; value: string; source: string }>;
    warnings?: Array<{ code: string; severity: string; message: string }>;
  } | null;
  spec: { downloadKbps: number; uploadKbps: number };
}

interface AllocationRuleRow {
  id: string;
  name: string;
  daysOfWeek: number[];
  startMinute: number;
  endMinute: number;
  priority: number;
  enabled: boolean;
  downloadKbps: number;
  uploadKbps: number;
}

interface PolicyRow {
  id: string;
  code: string;
  name: string;
  overlapStrategy: string;
  minDebounceSeconds: number;
  latestVersionNumber: number;
  publishedVersionId: string | null;
  versions: PolicyVersionRow[];
  allocationRules?: AllocationRuleRow[];
}

function PoliciesContent({ canManage, canPublish }: { canManage: boolean; canPublish: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detailTab, setDetailTab] = React.useState('versions');

  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [downKbps, setDownKbps] = React.useState('50000');
  const [upKbps, setUpKbps] = React.useState('25000');
  const [extraAttr, setExtraAttr] = React.useState('');

  const [previewResult, setPreviewResult] = React.useState<PolicyVersionRow['previewSnapshot']>(null);

  const [ruleName, setRuleName] = React.useState('');
  const [ruleStart, setRuleStart] = React.useState('0');
  const [ruleEnd, setRuleEnd] = React.useState('360');
  const [ruleDown, setRuleDown] = React.useState('100000');
  const [ruleUp, setRuleUp] = React.useState('50000');
  const [rulePriority, setRulePriority] = React.useState('20');

  const [evalInstant, setEvalInstant] = React.useState(new Date().toISOString());
  const [evalTz, setEvalTz] = React.useState('UTC');
  const [evalResult, setEvalResult] = React.useState<Record<string, unknown> | null>(null);

  const listQuery = useQuery({
    queryKey: ['policies'],
    queryFn: async () => (await api.get<{ data: PolicyRow[] }>('/policies')).data,
  });

  const detailQuery = useQuery({
    queryKey: ['policies', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => (await api.get<{ data: PolicyRow }>(`/policies/${selectedId}`)).data,
  });

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ['policies'] });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const extraAttributes = extraAttr.trim()
        ? [{ attribute: extraAttr.trim(), value: 'preview-val' }]
        : [];
      const created = (
        await api.post<{ data: PolicyRow }>('/policies', {
          name,
          code,
          spec: {
            downloadKbps: Number(downKbps),
            uploadKbps: Number(upKbps),
            extraAttributes,
          },
        })
      ).data;
      setOpen(false);
      setName('');
      setCode('');
      setExtraAttr('');
      setSelectedId(created.id);
      await refresh();
      toast.push('Policy created (draft v1).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Create failed', 'error');
    }
  }

  async function handlePreview(policyId: string, versionId: string) {
    try {
      const res = (
        await api.post<{ data: PolicyVersionRow['previewSnapshot'] }>(
          `/policies/${policyId}/versions/${versionId}/preview`,
          { targetVendor: 'MIKROTIK_STUB' },
        )
      ).data;
      setPreviewResult(res);
      await refresh();
      toast.push('Compile preview generated. Ready to publish.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Preview failed', 'error');
    }
  }

  async function handlePublish(policyId: string, versionId: string) {
    try {
      await api.post(`/policies/${policyId}/versions/${versionId}/publish`);
      await refresh();
      toast.push('Policy version published.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Publish failed', 'error');
    }
  }

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    try {
      await api.post(`/policies/${selectedId}/allocations`, {
        name: ruleName,
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startMinute: Number(ruleStart),
        endMinute: Number(ruleEnd),
        priority: Number(rulePriority),
        downloadKbps: Number(ruleDown),
        uploadKbps: Number(ruleUp),
      });
      setRuleName('');
      await refresh();
      toast.push('Allocation rule added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to add rule', 'error');
    }
  }

  async function handleEvaluate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    try {
      const res = (
        await api.post<{ data: Record<string, unknown> }>(`/policies/${selectedId}/allocations/evaluate`, {
          instantIso: evalInstant,
          timeZone: evalTz,
        })
      ).data;
      setEvalResult(res);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Evaluation failed', 'error');
    }
  }

  const detail = detailQuery.data;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.policies.title}</h1>
        {canManage ? (
          <Button type="button" onClick={() => setOpen(true)}>
            {t.policies.createPolicy}
          </Button>
        ) : null}
      </div>

      {listQuery.isError ? (
        <ErrorState message="Could not load policies." onRetry={() => void listQuery.refetch()} />
      ) : (
        <Table
          loading={listQuery.isLoading}
          rows={listQuery.data ?? []}
          emptyText="No RADIUS policies yet."
          columns={[
            { key: 'name', header: 'Name', render: (p) => <strong>{p.name}</strong> },
            { key: 'code', header: 'Code', render: (p) => p.code },
            { key: 'strategy', header: 'Overlap', render: (p) => p.overlapStrategy },
            { key: 'ver', header: 'Latest', render: (p) => `v${p.latestVersionNumber}` },
            {
              key: 'pub',
              header: 'Status',
              render: (p) =>
                p.publishedVersionId ? <Badge tone="success">Published</Badge> : <Badge tone="warning">Draft</Badge>,
            },
            {
              key: 'act',
              header: '',
              render: (p) => (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPreviewResult(null);
                    setEvalResult(null);
                    setSelectedId(p.id);
                  }}
                >
                  Inspect
                </Button>
              ),
            },
          ]}
        />
      )}

      {detail ? (
        <div style={{ marginTop: 16 }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 17 }}>
              {detail.name} ({detail.code})
            </h2>
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedId(null)}>
              Close
            </Button>
          </div>
          <Tabs
            activeId={detailTab}
            onChange={setDetailTab}
            items={[
              { id: 'versions', label: 'Versions & Preview' },
              { id: 'allocations', label: 'Time/Day Allocations' },
            ]}
          />
          {detailTab === 'versions' ? (
            <>
              <Table
                rows={detail.versions}
                columns={[
                  { key: 'v', header: 'Version', render: (v) => `v${v.versionNumber}` },
                  {
                    key: 's',
                    header: 'State',
                    render: (v) => (
                      <Badge tone={v.state === 'PUBLISHED' ? 'success' : v.state === 'DRAFT' ? 'warning' : 'neutral'}>
                        {v.state}
                      </Badge>
                    ),
                  },
                  { key: 'r', header: 'Rate', render: (v) => `${v.spec.downloadKbps}/${v.spec.uploadKbps} kbps` },
                  {
                    key: 'p',
                    header: 'Preview',
                    render: (v) => (v.previewDigest ? <Badge tone="info">Previewed</Badge> : 'Required'),
                  },
                  {
                    key: 'a',
                    header: '',
                    render: (v) => (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Button type="button" size="sm" variant="secondary" onClick={() => void handlePreview(detail.id, v.id)}>
                          Preview
                        </Button>
                        {canPublish && v.state === 'DRAFT' ? (
                          <Button type="button" size="sm" onClick={() => void handlePublish(detail.id, v.id)}>
                            Publish
                          </Button>
                        ) : null}
                      </div>
                    ),
                  },
                ]}
              />
              {previewResult ? (
                <div style={{ marginTop: 14 }}>
                  <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>
                    Compile Preview ({previewResult.targetVendor})
                  </h3>
                  {(previewResult.warnings ?? []).map((w, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: 'var(--isp-warning)', marginBottom: 4 }}>
                      [{w.code}] {w.message}
                    </div>
                  ))}
                  <pre style={{ fontSize: 12, background: 'var(--isp-bg)', padding: 10, borderRadius: 6, overflowX: 'auto' }}>
                    {JSON.stringify(previewResult.wouldSend ?? [], null, 2)}
                  </pre>
                </div>
              ) : null}
            </>
          ) : (
            <div>
              <Table
                rows={detail.allocationRules ?? []}
                emptyText="No allocation rules yet."
                columns={[
                  { key: 'n', header: 'Name', render: (r) => r.name },
                  { key: 'w', header: 'Minutes', render: (r) => `${r.startMinute}..${r.endMinute}` },
                  { key: 'p', header: 'Priority', render: (r) => r.priority },
                  { key: 'rate', header: 'Rate', render: (r) => `${r.downloadKbps}/${r.uploadKbps} kbps` },
                ]}
              />
              {canManage ? (
                <form onSubmit={(e) => void handleAddRule(e)} style={{ marginTop: 14 }}>
                  <h3 style={{ fontSize: 14, marginBottom: 8 }}>Add Rule</h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <Input label="Name" required value={ruleName} onChange={(e) => setRuleName(e.target.value)} />
                    <Input label="Start Min (0..1439)" type="number" required value={ruleStart} onChange={(e) => setRuleStart(e.target.value)} />
                    <Input label="End Min (1..1440)" type="number" required value={ruleEnd} onChange={(e) => setRuleEnd(e.target.value)} />
                    <Input label="Download kbps" type="number" required value={ruleDown} onChange={(e) => setRuleDown(e.target.value)} />
                    <Input label="Upload kbps" type="number" required value={ruleUp} onChange={(e) => setRuleUp(e.target.value)} />
                    <Input label="Priority" type="number" required value={rulePriority} onChange={(e) => setRulePriority(e.target.value)} />
                  </div>
                  <Button type="submit" size="sm">
                    Add Allocation Rule
                  </Button>
                </form>
              ) : null}
              <form onSubmit={(e) => void handleEvaluate(e)} style={{ marginTop: 16 }}>
                <h3 style={{ fontSize: 14, marginBottom: 8 }}>Evaluate Instant</h3>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <Input label="UTC Instant (ISO)" required value={evalInstant} onChange={(e) => setEvalInstant(e.target.value)} />
                  <Input label="IANA Timezone" required value={evalTz} onChange={(e) => setEvalTz(e.target.value)} />
                </div>
                <Button type="submit" size="sm" variant="secondary">
                  Evaluate
                </Button>
                {evalResult ? (
                  <pre style={{ fontSize: 12, background: 'var(--isp-bg)', padding: 10, borderRadius: 6, marginTop: 8 }}>
                    {JSON.stringify(evalResult, null, 2)}
                  </pre>
                ) : null}
              </form>
            </div>
          )}
        </Card>
        </div>
      ) : null}

      <Modal open={open} title={t.policies.createPolicy} onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
          <Input label="Policy Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Code" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="POL-50M" />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Input label="Download (kbps)" type="number" required value={downKbps} onChange={(e) => setDownKbps(e.target.value)} />
            <Input label="Upload (kbps)" type="number" required value={upKbps} onChange={(e) => setUpKbps(e.target.value)} />
          </div>
          <Input
            label="Optional Extra Dictionary Attribute (test unknown warning)"
            value={extraAttr}
            onChange={(e) => setExtraAttr(e.target.value)}
            placeholder="Custom-Vendor-Attr"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function PoliciesPage() {
  return (
    <AppShell>
      {(me) => (
        <PoliciesContent
          canManage={me.permissions.includes('network.policy.manage')}
          canPublish={me.permissions.includes('catalog.policy.publish')}
        />
      )}
    </AppShell>
  );
}
