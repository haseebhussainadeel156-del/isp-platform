'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

type RadiusAttrType = 'CHECK' | 'REPLY';
type RadiusAttrOp = ':=' | '=' | '+=' | '==' | '!=' | '>=' | '<=' | '=~';

interface DictionaryEntry {
  attribute: string;
  vendor: string;
  defaultAttrType: RadiusAttrType;
  defaultOp: RadiusAttrOp;
  hint: string;
}

interface AttributeRow {
  listChoice: string;
  attribute: string;
  op: RadiusAttrOp;
  attrType: RadiusAttrType;
  value: string;
  vendor?: string;
}

interface RadiusSpecPayload {
  downloadKbps: number;
  uploadKbps: number;
  simultaneousSessions?: number | null;
  extraAttributes?: Array<{
    attribute: string;
    value: string;
    vendor?: string;
    attrType?: RadiusAttrType;
    op?: RadiusAttrOp;
  }>;
  [key: string]: unknown;
}

interface PolicyVersionRow {
  id: string;
  versionNumber: number;
  state: string;
  previewDigest: string | null;
  changeNotes: string | null;
  previewSnapshot: {
    targetVendor?: string;
    wouldSend?: Array<{
      vendor: string;
      attrType?: RadiusAttrType;
      op?: RadiusAttrOp;
      attribute: string;
      value: string;
      source: string;
    }>;
    warnings?: Array<{ code: string; severity: string; message: string }>;
  } | null;
  spec: RadiusSpecPayload;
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
  description: string | null;
  overlapStrategy: string;
  minDebounceSeconds: number;
  latestVersionNumber: number;
  publishedVersionId: string | null;
  allocationRuleCount?: number;
  versions: PolicyVersionRow[];
  allocationRules?: AllocationRuleRow[];
}

const DEFAULT_OPS: RadiusAttrOp[] = [':=', '=', '+=', '==', '!=', '>=', '<=', '=~'];
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function starterAttributeRows(): AttributeRow[] {
  return [
    {
      listChoice: 'Mikrotik-Rate-Limit',
      attribute: 'Mikrotik-Rate-Limit',
      op: ':=',
      attrType: 'REPLY',
      value: '4M/4M 8M/8M 3M/3M 30/30 8',
      vendor: 'MikroTik',
    },
    {
      listChoice: 'Simultaneous-Use',
      attribute: 'Simultaneous-Use',
      op: ':=',
      attrType: 'CHECK',
      value: '1',
      vendor: 'FreeRADIUS',
    },
  ];
}

function emptyAttrRow(): AttributeRow {
  return {
    listChoice: 'Mikrotik-Rate-Limit',
    attribute: 'Mikrotik-Rate-Limit',
    op: ':=',
    attrType: 'REPLY',
    value: '',
    vendor: 'MikroTik',
  };
}

function parseRateTokenToKbps(token: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([kKmMgG]?)$/.exec(token.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = m[2].toLowerCase();
  if (unit === 'g') return Math.round(num * 1_000_000);
  if (unit === 'm') return Math.round(num * 1000);
  if (unit === 'k') return Math.round(num);
  // Bare integer in MikroTik rate limit is bps; convert safely to kbps.
  return Math.max(64, Math.round(num / 1000));
}

function deriveBaseRatesFromAttributes(rows: AttributeRow[], fallbackSpec?: RadiusSpecPayload): {
  downloadKbps: number;
  uploadKbps: number;
} {
  const rateRow = rows.find((r) => r.attribute.trim() === 'Mikrotik-Rate-Limit' && r.value.trim());
  if (rateRow) {
    const firstToken = rateRow.value.trim().split(/\s+/)[0] ?? '';
    const [rxRaw, txRaw] = firstToken.split('/');
    const up = rxRaw ? parseRateTokenToKbps(rxRaw) : null;
    const down = txRaw ? parseRateTokenToKbps(txRaw) : null;
    if (up && down) {
      return {
        uploadKbps: Math.max(64, up),
        downloadKbps: Math.max(64, down),
      };
    }
  }
  return {
    downloadKbps: fallbackSpec?.downloadKbps ?? 1000,
    uploadKbps: fallbackSpec?.uploadKbps ?? 1000,
  };
}

function strOrNull(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function PoliciesContent({ canManage, canPublish }: { canManage: boolean; canPublish: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingDraft, setEditingDraft] = React.useState<{
    policyId: string;
    versionId: string;
    versionNumber: number;
    baseSpec: RadiusSpecPayload;
  } | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detailTab, setDetailTab] = React.useState('versions');

  // Zalpro Edit Policy fields: Group Name + Code + repeatable Attributes (+ Add More)
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [attrRows, setAttrRows] = React.useState<AttributeRow[]>(starterAttributeRows());

  const [previewResult, setPreviewResult] = React.useState<PolicyVersionRow['previewSnapshot']>(null);

  // Time/Day allocation rules tab (existing E4 engine)
  const [ruleName, setRuleName] = React.useState('');
  const [ruleDays, setRuleDays] = React.useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [ruleStart, setRuleStart] = React.useState('0');
  const [ruleEnd, setRuleEnd] = React.useState('360');
  const [ruleDown, setRuleDown] = React.useState('10000');
  const [ruleUp, setRuleUp] = React.useState('10000');
  const [rulePriority, setRulePriority] = React.useState('20');

  const [evalInstant, setEvalInstant] = React.useState(new Date().toISOString());
  const [evalTz, setEvalTz] = React.useState('UTC');
  const [evalResult, setEvalResult] = React.useState<Record<string, unknown> | null>(null);

  const dictQuery = useQuery({
    queryKey: ['policies', 'dictionary'],
    queryFn: async () =>
      (await api.get<{ data: { attributes: DictionaryEntry[]; operators: RadiusAttrOp[] } }>('/policies/dictionary'))
        .data,
  });

  const listQuery = useQuery({
    queryKey: ['policies'],
    queryFn: async () => (await api.get<{ data: PolicyRow[] }>('/policies')).data,
  });

  const detailQuery = useQuery({
    queryKey: ['policies', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => (await api.get<{ data: PolicyRow }>(`/policies/${selectedId}`)).data,
  });

  const dictionary = dictQuery.data?.attributes ?? [];
  const operators = dictQuery.data?.operators ?? DEFAULT_OPS;

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ['policies'] });
  }

  function openCreateModal() {
    setEditingDraft(null);
    setName('');
    setCode('');
    setAttrRows(starterAttributeRows());
    setModalOpen(true);
  }

  function openEditDraftModal(policy: PolicyRow, ver: PolicyVersionRow) {
    const s = ver.spec;
    setEditingDraft({ policyId: policy.id, versionId: ver.id, versionNumber: ver.versionNumber, baseSpec: s });
    setName(policy.name);
    setCode(policy.code);

    const existingExtras = (s.extraAttributes ?? []).map((attr) => {
      const known = dictionary.some((d) => d.attribute === attr.attribute);
      return {
        listChoice: known ? attr.attribute : '__CUSTOM__',
        attribute: attr.attribute,
        op: attr.op ?? ':=',
        attrType: attr.attrType ?? 'REPLY',
        value: attr.value,
        vendor: attr.vendor,
      };
    });

    if (existingExtras.length > 0) {
      setAttrRows(existingExtras);
    } else {
      const rx = s.uploadKbps >= 1000 && s.uploadKbps % 1000 === 0 ? `${s.uploadKbps / 1000}M` : `${s.uploadKbps}k`;
      const tx = s.downloadKbps >= 1000 && s.downloadKbps % 1000 === 0 ? `${s.downloadKbps / 1000}M` : `${s.downloadKbps}k`;
      const synthesized: AttributeRow[] = [
        {
          listChoice: 'Mikrotik-Rate-Limit',
          attribute: 'Mikrotik-Rate-Limit',
          op: ':=',
          attrType: 'REPLY',
          value: `${rx}/${tx}`,
          vendor: 'MikroTik',
        },
      ];
      if (s.simultaneousSessions) {
        synthesized.push({
          listChoice: 'Simultaneous-Use',
          attribute: 'Simultaneous-Use',
          op: ':=',
          attrType: 'CHECK',
          value: String(s.simultaneousSessions),
          vendor: 'FreeRADIUS',
        });
      }
      setAttrRows(synthesized);
    }
    setModalOpen(true);
  }

  function buildSpecPayload(): RadiusSpecPayload {
    const cleanedRows = attrRows
      .filter((r) => r.attribute.trim() && r.value.trim())
      .map((r) => ({
        attribute: r.attribute.trim(),
        value: r.value.trim(),
        op: r.op,
        attrType: r.attrType,
        ...(r.vendor ? { vendor: r.vendor } : {}),
      }));
    const rates = deriveBaseRatesFromAttributes(attrRows, editingDraft?.baseSpec);
    const simRow = cleanedRows.find((r) => r.attribute === 'Simultaneous-Use');
    const parsedSim = simRow ? Number(simRow.value) : NaN;
    return {
      downloadKbps: rates.downloadKbps,
      uploadKbps: rates.uploadKbps,
      simultaneousSessions:
        Number.isInteger(parsedSim) && parsedSim >= 1 && parsedSim <= 100 ? parsedSim : null,
      extraAttributes: cleanedRows,
    };
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = attrRows.filter((r) => r.attribute.trim() && r.value.trim());
    if (cleaned.length === 0) {
      toast.push('Add at least one attribute with a name and value.', 'error');
      return;
    }
    try {
      const spec = buildSpecPayload();
      if (editingDraft) {
        await api.patch(`/policies/${editingDraft.policyId}/versions/${editingDraft.versionId}`, {
          spec,
          changeNotes: 'Updated policy attributes',
        });
        toast.push(`Draft v${editingDraft.versionNumber} updated. Run Preview before publishing.`, 'success');
      } else {
        const autoCode =
          strOrNull(code) ??
          name
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 32);
        const created = (
          await api.post<{ data: PolicyRow }>('/policies', {
            name: name.trim(),
            code: autoCode || 'POL-NEW',
            spec,
          })
        ).data;
        setSelectedId(created.id);
        toast.push('Policy created (draft v1). Run Preview before publishing.', 'success');
      }
      setModalOpen(false);
      await refresh();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  }

  async function handleCreateNewVersion(policyId: string) {
    try {
      const ver = (await api.post<{ data: PolicyVersionRow }>(`/policies/${policyId}/versions`, {})).data;
      await refresh();
      toast.push(`Draft v${ver.versionNumber} created.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to create version', 'error');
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
    if (ruleDays.length === 0) {
      toast.push('Select at least one day of the week.', 'error');
      return;
    }
    try {
      await api.post(`/policies/${selectedId}/allocations`, {
        name: ruleName,
        daysOfWeek: ruleDays,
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

  async function handleDeleteRule(ruleId: string) {
    if (!selectedId) return;
    try {
      await api.delete(`/policies/${selectedId}/allocations/${ruleId}`);
      await refresh();
      toast.push('Allocation rule removed.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to remove rule', 'error');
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

  function updateAttrRow(idx: number, patch: Partial<AttributeRow>) {
    setAttrRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function onSelectDictAttr(idx: number, choice: string) {
    if (choice === '__CUSTOM__') {
      updateAttrRow(idx, { listChoice: '__CUSTOM__', vendor: undefined });
      return;
    }
    const entry = dictionary.find((d) => d.attribute === choice);
    updateAttrRow(idx, {
      listChoice: choice,
      attribute: choice,
      attrType: entry?.defaultAttrType ?? 'REPLY',
      op: entry?.defaultOp ?? ':=',
      vendor: entry?.vendor,
    });
  }

  const detail = detailQuery.data;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.policies.title}</h1>
        {canManage ? (
          <Button type="button" onClick={openCreateModal}>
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
            { key: 'name', header: 'Group Name', render: (p) => <strong>{p.name}</strong> },
            { key: 'code', header: 'Code', render: (p) => p.code },
            {
              key: 'attrs',
              header: 'Attributes',
              render: (p) => p.versions[0]?.spec.extraAttributes?.length ?? 0,
            },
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
              <div style={{ display: 'flex', gap: 6 }}>
                {canManage ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => void handleCreateNewVersion(detail.id)}>
                    New Draft Version
                  </Button>
                ) : null}
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedId(null)}>
                  Close
                </Button>
              </div>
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
                    {
                      key: 'attrs',
                      header: 'Attributes',
                      render: (v) =>
                        (v.spec.extraAttributes ?? []).length > 0
                          ? (v.spec.extraAttributes ?? [])
                              .map((a) => `${a.attribute} ${a.op ?? ':='} ${a.value}`)
                              .join(' · ')
                          : `${v.spec.downloadKbps}/${v.spec.uploadKbps} kbps`,
                    },
                    {
                      key: 'p',
                      header: 'Preview',
                      render: (v) => (v.previewDigest ? <Badge tone="info">Previewed</Badge> : 'Required'),
                    },
                    {
                      key: 'a',
                      header: '',
                      render: (v) => (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {canManage && v.state === 'DRAFT' ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditDraftModal(detail, v)}
                            >
                              Edit Draft
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => void handlePreview(detail.id, v.id)}
                          >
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
                    <div className="isp-table-wrap" style={{ marginTop: 8 }}>
                      <table className="isp-table">
                        <thead>
                          <tr>
                            <th>Type</th>
                            <th>Attribute</th>
                            <th>OP</th>
                            <th>Value</th>
                            <th>Vendor</th>
                            <th>Source</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(previewResult.wouldSend ?? []).map((row, idx) => (
                            <tr key={idx}>
                              <td>
                                <Badge tone={row.attrType === 'CHECK' ? 'warning' : 'info'}>
                                  {row.attrType ?? 'REPLY'}
                                </Badge>
                              </td>
                              <td>
                                <strong>{row.attribute}</strong>
                              </td>
                              <td>
                                <code>{row.op ?? ':='}</code>
                              </td>
                              <td>
                                <code>{row.value}</code>
                              </td>
                              <td>{row.vendor}</td>
                              <td>{row.source}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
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
                    {
                      key: 'd',
                      header: 'Days',
                      render: (r) => r.daysOfWeek.map((d) => DAY_LABELS[d] ?? d).join(', '),
                    },
                    { key: 'w', header: 'Minutes', render: (r) => `${r.startMinute}..${r.endMinute}` },
                    { key: 'p', header: 'Priority', render: (r) => r.priority },
                    { key: 'rate', header: 'Rate', render: (r) => `${r.downloadKbps}/${r.uploadKbps} kbps` },
                    {
                      key: 'del',
                      header: '',
                      render: (r) =>
                        canManage ? (
                          <Button type="button" size="sm" variant="ghost" onClick={() => void handleDeleteRule(r.id)}>
                            Remove
                          </Button>
                        ) : null,
                    },
                  ]}
                />
                {canManage ? (
                  <form onSubmit={(e) => void handleAddRule(e)} style={{ marginTop: 14 }}>
                    <h3 style={{ fontSize: 14, marginBottom: 8 }}>Add Time/Day Bandwidth Rule</h3>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                      {DAY_LABELS.map((label, dayIdx) => {
                        const checked = ruleDays.includes(dayIdx);
                        return (
                          <label key={label} className="isp-toggle-row" style={{ marginBottom: 0 }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setRuleDays((prev) =>
                                  checked ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort(),
                                )
                              }
                            />
                            {label}
                          </label>
                        );
                      })}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                      <Input label="Rule Name" required value={ruleName} onChange={(e) => setRuleName(e.target.value)} />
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
                  <h3 style={{ fontSize: 14, marginBottom: 8 }}>Test Speed at Specific Time</h3>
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

      <Modal
        open={modalOpen}
        wide
        title={editingDraft ? `Edit Policy — ${name} (v${editingDraft.versionNumber})` : 'Add Policy'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={(e) => void handleSave(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: editingDraft ? '1fr' : '1fr 1fr', gap: 10 }}>
            <Input
              label="Group Name *"
              required
              disabled={Boolean(editingDraft)}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="4M"
            />
            {!editingDraft ? (
              <Input
                label="Code *"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="4M"
                helperText="Short unique ID (letters, digits, - or _)"
              />
            ) : null}
          </div>

          {attrRows.map((row, idx) => (
            <div key={idx} className="isp-form-section">
              <div className="isp-form-section-title">
                <span style={{ textDecoration: 'underline' }}>Attribute {idx + 1}</span>
                {attrRows.length > 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setAttrRows((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
              <Select
                label={`Attribute List ${idx + 1} *`}
                value={row.listChoice}
                onChange={(e) => onSelectDictAttr(idx, e.target.value)}
                options={[
                  ...dictionary.map((d) => ({ value: d.attribute, label: `${d.attribute} (${d.vendor})` })),
                  { value: '__CUSTOM__', label: 'Custom attribute…' },
                ]}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Select
                  label={`Attribute OP ${idx + 1} *`}
                  value={row.op}
                  onChange={(e) => updateAttrRow(idx, { op: e.target.value as RadiusAttrOp })}
                  options={operators.map((op) => ({ value: op, label: op }))}
                />
                <Select
                  label={`Attribute Type ${idx + 1} *`}
                  value={row.attrType}
                  onChange={(e) => updateAttrRow(idx, { attrType: e.target.value as RadiusAttrType })}
                  options={[
                    { value: 'REPLY', label: 'Reply' },
                    { value: 'CHECK', label: 'Check' },
                  ]}
                />
              </div>
              <Input
                label={`Attribute Name ${idx + 1} *`}
                required
                value={row.attribute}
                onChange={(e) => updateAttrRow(idx, { attribute: e.target.value })}
              />
              <div className="isp-field" style={{ marginBottom: 8 }}>
                <label className="isp-label">Attribute Value {idx + 1} *</label>
                <textarea
                  className="isp-textarea"
                  rows={2}
                  required
                  value={row.value}
                  onChange={(e) => updateAttrRow(idx, { value: e.target.value })}
                  placeholder="4M/4M 8M/8M 3M/3M 30/30 8"
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setAttrRows((prev) => [...prev, emptyAttrRow()])}
              >
                + Add More
              </Button>
            </div>
          ))}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{editingDraft ? 'Save Draft' : 'Submit'}</Button>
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
