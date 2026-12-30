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

interface ExtraAttributeRow {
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
  burstDownloadKbps?: number | null;
  burstUploadKbps?: number | null;
  burstThresholdDownloadKbps?: number | null;
  burstThresholdUploadKbps?: number | null;
  burstTimeSeconds?: number | null;
  burstTimeUploadSeconds?: number | null;
  burstTimeDownloadSeconds?: number | null;
  priority?: number | null;
  addressList?: string | null;
  ipv4Pool?: string | null;
  staticIpv4?: string | null;
  ipv6PrefixPool?: string | null;
  delegatedIpv6PrefixPool?: string | null;
  vlanId?: number | null;
  sessionTimeoutSeconds?: number | null;
  idleTimeoutSeconds?: number | null;
  simultaneousSessions?: number | null;
  allowedService?: string | null;
  quotaProfile?: string | null;
  expiredFallbackProfile?: string | null;
  disabledFallbackProfile?: string | null;
  extraAttributes?: Array<{
    attribute: string;
    value: string;
    vendor?: string;
    attrType?: RadiusAttrType;
    op?: RadiusAttrOp;
  }>;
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

function emptyAttrRow(): ExtraAttributeRow {
  return {
    listChoice: 'Mikrotik-Rate-Limit',
    attribute: 'Mikrotik-Rate-Limit',
    op: ':=',
    attrType: 'REPLY',
    value: '',
  };
}

function numOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function PoliciesContent({ canManage, canPublish }: { canManage: boolean; canPublish: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingDraft, setEditingDraft] = React.useState<{ policyId: string; versionId: string; versionNumber: number } | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detailTab, setDetailTab] = React.useState('versions');

  // Policy create/edit fields
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [changeNotes, setChangeNotes] = React.useState('');
  const [downKbps, setDownKbps] = React.useState('5000');
  const [upKbps, setUpKbps] = React.useState('5000');
  const [burstDownKbps, setBurstDownKbps] = React.useState('');
  const [burstUpKbps, setBurstUpKbps] = React.useState('');
  const [burstThreshDown, setBurstThreshDown] = React.useState('');
  const [burstThreshUp, setBurstThreshUp] = React.useState('');
  const [burstTimeUp, setBurstTimeUp] = React.useState('');
  const [burstTimeDown, setBurstTimeDown] = React.useState('');
  const [priority, setPriority] = React.useState('8');
  const [ipv4Pool, setIpv4Pool] = React.useState('');
  const [staticIpv4, setStaticIpv4] = React.useState('');
  const [ipv6PrefixPool, setIpv6PrefixPool] = React.useState('');
  const [addressList, setAddressList] = React.useState('');
  const [vlanId, setVlanId] = React.useState('');
  const [simultaneousSessions, setSimultaneousSessions] = React.useState('1');
  const [sessionTimeout, setSessionTimeout] = React.useState('');
  const [idleTimeout, setIdleTimeout] = React.useState('');
  const [quotaProfile, setQuotaProfile] = React.useState('');
  const [expiredFallback, setExpiredFallback] = React.useState('');
  const [disabledFallback, setDisabledFallback] = React.useState('');
  const [extraRows, setExtraRows] = React.useState<ExtraAttributeRow[]>([]);

  const [previewResult, setPreviewResult] = React.useState<PolicyVersionRow['previewSnapshot']>(null);

  // Allocation rule form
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

  function resetForm() {
    setEditingDraft(null);
    setName('');
    setCode('');
    setDescription('');
    setChangeNotes('');
    setDownKbps('5000');
    setUpKbps('5000');
    setBurstDownKbps('');
    setBurstUpKbps('');
    setBurstThreshDown('');
    setBurstThreshUp('');
    setBurstTimeUp('');
    setBurstTimeDown('');
    setPriority('8');
    setIpv4Pool('');
    setStaticIpv4('');
    setIpv6PrefixPool('');
    setAddressList('');
    setVlanId('');
    setSimultaneousSessions('1');
    setSessionTimeout('');
    setIdleTimeout('');
    setQuotaProfile('');
    setExpiredFallback('');
    setDisabledFallback('');
    setExtraRows([]);
  }

  function openCreateModal() {
    resetForm();
    setModalOpen(true);
  }

  function openEditDraftModal(policy: PolicyRow, ver: PolicyVersionRow) {
    const s = ver.spec;
    setEditingDraft({ policyId: policy.id, versionId: ver.id, versionNumber: ver.versionNumber });
    setName(policy.name);
    setCode(policy.code);
    setDescription(policy.description ?? '');
    setChangeNotes(ver.changeNotes ?? '');
    setDownKbps(String(s.downloadKbps));
    setUpKbps(String(s.uploadKbps));
    setBurstDownKbps(s.burstDownloadKbps ? String(s.burstDownloadKbps) : '');
    setBurstUpKbps(s.burstUploadKbps ? String(s.burstUploadKbps) : '');
    setBurstThreshDown(s.burstThresholdDownloadKbps ? String(s.burstThresholdDownloadKbps) : '');
    setBurstThreshUp(s.burstThresholdUploadKbps ? String(s.burstThresholdUploadKbps) : '');
    setBurstTimeUp(
      s.burstTimeUploadSeconds
        ? String(s.burstTimeUploadSeconds)
        : s.burstTimeSeconds
          ? String(s.burstTimeSeconds)
          : '',
    );
    setBurstTimeDown(
      s.burstTimeDownloadSeconds
        ? String(s.burstTimeDownloadSeconds)
        : s.burstTimeSeconds
          ? String(s.burstTimeSeconds)
          : '',
    );
    setPriority(s.priority ? String(s.priority) : '8');
    setIpv4Pool(s.ipv4Pool ?? '');
    setStaticIpv4(s.staticIpv4 ?? '');
    setIpv6PrefixPool(s.ipv6PrefixPool ?? '');
    setAddressList(s.addressList ?? '');
    setVlanId(s.vlanId ? String(s.vlanId) : '');
    setSimultaneousSessions(s.simultaneousSessions ? String(s.simultaneousSessions) : '');
    setSessionTimeout(s.sessionTimeoutSeconds ? String(s.sessionTimeoutSeconds) : '');
    setIdleTimeout(s.idleTimeoutSeconds ? String(s.idleTimeoutSeconds) : '');
    setQuotaProfile(s.quotaProfile ?? '');
    setExpiredFallback(s.expiredFallbackProfile ?? '');
    setDisabledFallback(s.disabledFallbackProfile ?? '');
    setExtraRows(
      (s.extraAttributes ?? []).map((attr) => {
        const known = dictionary.some((d) => d.attribute === attr.attribute);
        return {
          listChoice: known ? attr.attribute : '__CUSTOM__',
          attribute: attr.attribute,
          op: attr.op ?? ':=',
          attrType: attr.attrType ?? 'REPLY',
          value: attr.value,
          vendor: attr.vendor,
        };
      }),
    );
    setModalOpen(true);
  }

  function buildSpecPayload(): RadiusSpecPayload {
    const extraAttributes = extraRows
      .filter((r) => r.attribute.trim() && r.value.trim())
      .map((r) => ({
        attribute: r.attribute.trim(),
        value: r.value.trim(),
        op: r.op,
        attrType: r.attrType,
        ...(r.vendor ? { vendor: r.vendor } : {}),
      }));
    return {
      downloadKbps: Number(downKbps),
      uploadKbps: Number(upKbps),
      burstDownloadKbps: numOrNull(burstDownKbps),
      burstUploadKbps: numOrNull(burstUpKbps),
      burstThresholdDownloadKbps: numOrNull(burstThreshDown),
      burstThresholdUploadKbps: numOrNull(burstThreshUp),
      burstTimeUploadSeconds: numOrNull(burstTimeUp),
      burstTimeDownloadSeconds: numOrNull(burstTimeDown),
      priority: numOrNull(priority),
      ipv4Pool: strOrNull(ipv4Pool),
      staticIpv4: strOrNull(staticIpv4),
      ipv6PrefixPool: strOrNull(ipv6PrefixPool),
      addressList: strOrNull(addressList),
      vlanId: numOrNull(vlanId),
      simultaneousSessions: numOrNull(simultaneousSessions),
      sessionTimeoutSeconds: numOrNull(sessionTimeout),
      idleTimeoutSeconds: numOrNull(idleTimeout),
      quotaProfile: strOrNull(quotaProfile),
      expiredFallbackProfile: strOrNull(expiredFallback),
      disabledFallbackProfile: strOrNull(disabledFallback),
      extraAttributes,
    };
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      const spec = buildSpecPayload();
      if (editingDraft) {
        await api.patch(`/policies/${editingDraft.policyId}/versions/${editingDraft.versionId}`, {
          spec,
          changeNotes: strOrNull(changeNotes),
        });
        toast.push(`Draft v${editingDraft.versionNumber} updated. Run Preview again before publishing.`, 'success');
      } else {
        const created = (
          await api.post<{ data: PolicyRow }>('/policies', {
            name,
            code,
            description: strOrNull(description),
            spec,
            changeNotes: strOrNull(changeNotes),
          })
        ).data;
        setSelectedId(created.id);
        toast.push('Policy created (draft v1). Run Preview before publishing.', 'success');
      }
      setModalOpen(false);
      resetForm();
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

  function updateExtraRow(idx: number, patch: Partial<ExtraAttributeRow>) {
    setExtraRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function onSelectDictAttr(idx: number, choice: string) {
    if (choice === '__CUSTOM__') {
      updateExtraRow(idx, { listChoice: '__CUSTOM__', vendor: undefined });
      return;
    }
    const entry = dictionary.find((d) => d.attribute === choice);
    updateExtraRow(idx, {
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
            { key: 'rules', header: 'Time Rules', render: (p) => p.allocationRuleCount ?? 0 },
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
                    { key: 'r', header: 'Rate', render: (v) => `${v.spec.downloadKbps}/${v.spec.uploadKbps} kbps` },
                    {
                      key: 'pool',
                      header: 'Pool / Expire',
                      render: (v) => `${v.spec.ipv4Pool ?? '—'} / ${v.spec.expiredFallbackProfile ?? '—'}`,
                    },
                    {
                      key: 'extra',
                      header: 'Attributes',
                      render: (v) => (v.spec.extraAttributes?.length ?? 0),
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
                      Compile Preview ({previewResult.targetVendor}) — Future Phase 4 Check / Reply Output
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
        title={editingDraft ? `Edit Policy Draft v${editingDraft.versionNumber} — ${name}` : t.policies.createPolicy}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={(e) => void handleSave(e)}>
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">1. Group Identity</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Input
                label="Group Name *"
                required
                disabled={Boolean(editingDraft)}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="4M"
              />
              <Input
                label="Code *"
                required
                disabled={Boolean(editingDraft)}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="POL-4M"
              />
            </div>
            {!editingDraft ? (
              <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
            ) : null}
            <Input
              label="Change Notes"
              value={changeNotes}
              onChange={(e) => setChangeNotes(e.target.value)}
              placeholder="Initial 4M profile"
            />
          </div>

          <div className="isp-form-section">
            <h3 className="isp-form-section-title">2. Speed, Burst &amp; Priority</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <Input label="Download (kbps) *" type="number" required value={downKbps} onChange={(e) => setDownKbps(e.target.value)} />
              <Input label="Upload (kbps) *" type="number" required value={upKbps} onChange={(e) => setUpKbps(e.target.value)} />
              <Input label="Queue Priority (1-8)" type="number" min={1} max={8} value={priority} onChange={(e) => setPriority(e.target.value)} />
              <Input label="Burst Download (kbps)" type="number" value={burstDownKbps} onChange={(e) => setBurstDownKbps(e.target.value)} />
              <Input label="Burst Upload (kbps)" type="number" value={burstUpKbps} onChange={(e) => setBurstUpKbps(e.target.value)} />
              <Input label="Burst Threshold Down (kbps)" type="number" value={burstThreshDown} onChange={(e) => setBurstThreshDown(e.target.value)} />
              <Input label="Burst Threshold Up (kbps)" type="number" value={burstThreshUp} onChange={(e) => setBurstThreshUp(e.target.value)} />
              <Input label="Burst Time Up (sec)" type="number" value={burstTimeUp} onChange={(e) => setBurstTimeUp(e.target.value)} placeholder="30" />
              <Input label="Burst Time Down (sec)" type="number" value={burstTimeDown} onChange={(e) => setBurstTimeDown(e.target.value)} placeholder="30" />
            </div>
          </div>

          <div className="isp-form-section">
            <h3 className="isp-form-section-title">
              3. Pools, Fallback &amp; Session Limits (Future Phase 4 Enforcement)
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <Input label="IPv4 Pool" value={ipv4Pool} onChange={(e) => setIpv4Pool(e.target.value)} placeholder="5MB" />
              <Input label="Expire Fallback Profile / Pool" value={expiredFallback} onChange={(e) => setExpiredFallback(e.target.value)} placeholder="Expired" />
              <Input label="Disabled Fallback Profile" value={disabledFallback} onChange={(e) => setDisabledFallback(e.target.value)} placeholder="Disabled" />
              <Input label="Simultaneous Sessions" type="number" min={1} max={100} value={simultaneousSessions} onChange={(e) => setSimultaneousSessions(e.target.value)} />
              <Input label="Address List" value={addressList} onChange={(e) => setAddressList(e.target.value)} />
              <Input label="Static IPv4" value={staticIpv4} onChange={(e) => setStaticIpv4(e.target.value)} />
              <Input label="IPv6 Prefix Pool" value={ipv6PrefixPool} onChange={(e) => setIpv6PrefixPool(e.target.value)} />
              <Input label="VLAN ID (1-4094)" type="number" min={1} max={4094} value={vlanId} onChange={(e) => setVlanId(e.target.value)} />
              <Input label="Quota Profile Tag" value={quotaProfile} onChange={(e) => setQuotaProfile(e.target.value)} />
              <Input label="Session Timeout (sec)" type="number" value={sessionTimeout} onChange={(e) => setSessionTimeout(e.target.value)} />
              <Input label="Idle Timeout (sec)" type="number" value={idleTimeout} onChange={(e) => setIdleTimeout(e.target.value)} />
            </div>
          </div>

          <div className="isp-form-section">
            <h3 className="isp-form-section-title">
              <span>4. Additional RADIUS Attributes (Check / Reply)</span>
              <Button type="button" size="sm" variant="secondary" onClick={() => setExtraRows((prev) => [...prev, emptyAttrRow()])}>
                + Add More
              </Button>
            </h3>
            {extraRows.length === 0 ? (
              <p className="isp-field-help" style={{ margin: 0 }}>
                No extra attributes added. Click <strong>+ Add More</strong> to add custom Check or Reply attributes
                (for example <code>Mikrotik-Rate-Limit</code> or <code>Simultaneous-Use</code>).
              </p>
            ) : (
              extraRows.map((row, idx) => (
                <div
                  key={idx}
                  style={{
                    border: '1px solid var(--isp-border)',
                    borderRadius: 8,
                    padding: 12,
                    marginBottom: 10,
                    background: 'var(--isp-surface)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong style={{ fontSize: 12 }}>Attribute {idx + 1}</strong>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setExtraRows((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                    <Select
                      label="Attribute List *"
                      value={row.listChoice}
                      onChange={(e) => onSelectDictAttr(idx, e.target.value)}
                      options={[
                        ...dictionary.map((d) => ({ value: d.attribute, label: `${d.attribute} (${d.vendor})` })),
                        { value: '__CUSTOM__', label: 'Custom attribute…' },
                      ]}
                    />
                    <Select
                      label="Attribute OP *"
                      value={row.op}
                      onChange={(e) => updateExtraRow(idx, { op: e.target.value as RadiusAttrOp })}
                      options={operators.map((op) => ({ value: op, label: op }))}
                    />
                    <Select
                      label="Attribute Type *"
                      value={row.attrType}
                      onChange={(e) => updateExtraRow(idx, { attrType: e.target.value as RadiusAttrType })}
                      options={[
                        { value: 'REPLY', label: 'Reply (radgroupreply)' },
                        { value: 'CHECK', label: 'Check (radgroupcheck)' },
                      ]}
                    />
                    <Input
                      label="Attribute Name *"
                      required
                      value={row.attribute}
                      onChange={(e) => updateExtraRow(idx, { attribute: e.target.value })}
                    />
                  </div>
                  <div className="isp-field" style={{ marginBottom: 0 }}>
                    <label className="isp-label">Attribute Value *</label>
                    <textarea
                      className="isp-textarea"
                      rows={2}
                      required
                      value={row.value}
                      onChange={(e) => updateExtraRow(idx, { value: e.target.value })}
                      placeholder="e.g. 4M/4M 8M/8M 3M/3M 30/30 8 or 1"
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{editingDraft ? 'Save Draft' : t.common.create}</Button>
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
