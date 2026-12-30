'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, LoadingState, Select, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface SettingRow {
  key: string;
  value: unknown;
  isDefault: boolean;
}

function SettingsContent({ canManage, canReadTax, canManageTax }: { canManage: boolean; canReadTax: boolean; canManageTax: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState('tenant');
  const [secretKey, setSecretKey] = React.useState('smtp.password');
  const [secretRef, setSecretRef] = React.useState('env:SMTP_PASSWORD');

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await api.get<{ data: SettingRow[] }>('/settings')).data,
  });

  const entQuery = useQuery({
    queryKey: ['settings', 'entitlements'],
    queryFn: async () => (await api.get<{ data: Record<string, boolean> }>('/settings/entitlements')).data,
  });

  async function saveSetting(key: string, value: unknown) {
    try {
      await api.put(`/settings/${key}`, { value });
      await qc.invalidateQueries({ queryKey: ['settings'] });
      toast.push(`Updated ${key} (audited).`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function toggleModule(mod: string, nextValue: boolean) {
    try {
      await api.put(`/settings/entitlements/${mod}`, { value: nextValue });
      await qc.invalidateQueries({ queryKey: ['settings', 'entitlements'] });
      toast.push(`Module "${mod}" ${nextValue ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to update module', 'error');
    }
  }

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.settings.title}</h1>
      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'tenant', label: t.settings.tenantTab },
          ...(canReadTax ? [{ id: 'tax', label: 'Tax (C-20)' }] : []),
          { id: 'entitlements', label: t.settings.entitlementsTab },
          { id: 'secrets', label: t.settings.secretsTab },
        ]}
      />

      {tab === 'tenant' ? (
        settingsQuery.isLoading ? (
          <LoadingState />
        ) : settingsQuery.isError ? (
          <ErrorState message="Could not load settings." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(settingsQuery.data ?? []).map((s) => (
              <SettingEditor key={s.key} row={s} canManage={canManage} onSave={saveSetting} />
            ))}
          </div>
        )
      ) : null}

      {tab === 'entitlements' ? (
        entQuery.isLoading ? (
          <LoadingState />
        ) : entQuery.isError ? (
          <ErrorState message="Could not load entitlements." onRetry={() => void entQuery.refetch()} />
        ) : (
          <div className="isp-grid">
            {Object.entries(entQuery.data ?? {}).map(([mod, enabled]) => (
              <Card key={mod}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ textTransform: 'uppercase' }}>{mod}</strong>
                  <Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? 'Enabled' : 'Off'}</Badge>
                </div>
                {canManage ? (
                  <div style={{ marginTop: 12 }}>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void toggleModule(mod, !enabled)}
                    >
                      {enabled ? 'Disable' : 'Enable'}
                    </Button>
                  </div>
                ) : null}
              </Card>
            ))}
          </div>
        )
      ) : null}

      {tab === 'tax' && canReadTax ? <TaxSettingsTab canManageTax={canManageTax} /> : null}

      {tab === 'secrets' ? (
        <Card>
          <p style={{ marginTop: 0, color: 'var(--isp-muted)' }}>
            Plaintext secrets are forbidden. Store references only (<code>env:VAR</code>, <code>vault:path</code>, or{' '}
            <code>kms:key</code>).
          </p>
          <Input label="Secret key" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} />
          <Input label="Secret reference" value={secretRef} onChange={(e) => setSecretRef(e.target.value)} />
          {canManage ? (
            <Button type="button" onClick={() => void saveSetting(secretKey, secretRef)}>
              Save reference
            </Button>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

function SettingEditor({
  row,
  canManage,
  onSave,
}: {
  row: SettingRow;
  canManage: boolean;
  onSave: (key: string, value: unknown) => Promise<void>;
}) {
  const isBool = typeof row.value === 'boolean';
  const isNum = typeof row.value === 'number';
  const isObj = typeof row.value === 'object' && row.value !== null;
  const [val, setVal] = React.useState(isObj ? JSON.stringify(row.value) : String(row.value));
  const toast = useToast();

  React.useEffect(() => {
    setVal(isObj ? JSON.stringify(row.value) : String(row.value));
  }, [row.value, isObj]);

  function handleSave() {
    if (isNum) {
      const parsed = Number(val);
      if (!Number.isFinite(parsed)) {
        toast.push(`Enter a valid number for ${row.key}.`, 'error');
        return;
      }
      void onSave(row.key, parsed);
      return;
    }
    if (isObj) {
      try {
        void onSave(row.key, JSON.parse(val));
      } catch {
        toast.push(`Enter valid JSON for ${row.key}.`, 'error');
      }
      return;
    }
    void onSave(row.key, val);
  }

  return (
    <Card>
      <div
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
      >
        <div>
          <strong>{row.key}</strong> {row.isDefault ? <Badge tone="neutral">default</Badge> : null}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {isBool ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!canManage}
              onClick={() => void onSave(row.key, !row.value)}
            >
              {row.value ? 'True (toggle)' : 'False (toggle)'}
            </Button>
          ) : (
            <>
              <input
                className="isp-input"
                style={{ width: 200 }}
                disabled={!canManage}
                value={val}
                onChange={(e) => setVal(e.target.value)}
                aria-label={row.key}
              />
              {canManage ? (
                <Button type="button" size="sm" onClick={handleSave}>
                  {t.common.save}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  return (
    <AppShell>
      {(me) => (
        <SettingsContent
          canManage={me.permissions.includes('system.settings.manage')}
          canReadTax={me.permissions.includes('billing.tax.read')}
          canManageTax={me.permissions.includes('billing.tax.manage')}
        />
      )}
    </AppShell>
  );
}

interface TaxComponent {
  id: string;
  name: string;
  rateBps: number;
  mode: 'EXCLUSIVE' | 'INCLUSIVE';
  priority: number;
  roundingMode: 'HALF_UP' | 'HALF_EVEN' | 'TRUNCATE';
  appliesTo: Array<'RECURRING' | 'ONE_TIME' | 'FEE'>;
}

function TaxSettingsTab({ canManageTax }: { canManageTax: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [registrationNumber, setRegistrationNumber] = React.useState('');
  const [compound, setCompound] = React.useState(false);
  const [components, setComponents] = React.useState<TaxComponent[]>([]);
  const [previewAmt, setPreviewAmt] = React.useState('10000');
  const [previewResult, setPreviewResult] = React.useState<{
    taxMode: string;
    netMinor: string;
    taxMinor: string;
    totalMinor: string;
    lines: Array<{ name: string; rateBps: number; mode: string; taxMinor: string }>;
  } | null>(null);

  const taxQuery = useQuery({
    queryKey: ['billing', 'tax-config'],
    queryFn: async () =>
      (await api.get<{ data: { registrationNumber: string | null; compound: boolean; components: TaxComponent[] } }>('/billing/tax-config')).data,
  });

  React.useEffect(() => {
    if (taxQuery.data) {
      setRegistrationNumber(taxQuery.data.registrationNumber ?? '');
      setCompound(Boolean(taxQuery.data.compound));
      setComponents(taxQuery.data.components ?? []);
    }
  }, [taxQuery.data]);

  if (taxQuery.isLoading) return <LoadingState />;
  if (taxQuery.isError) return <ErrorState message="Could not load tax configuration." onRetry={() => void taxQuery.refetch()} />;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.put('/billing/tax-config', {
        registrationNumber: registrationNumber.trim() || null,
        compound,
        components,
      });
      await qc.invalidateQueries({ queryKey: ['billing', 'tax-config'] });
      toast.push('Tenant tax configuration saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save tax configuration', 'error');
    }
  }

  async function handlePreview() {
    try {
      const res = (
        await api.post<{ data: typeof previewResult }>('/billing/tax-preview', {
          amountMinor: previewAmt.trim() || '0',
          applicability: 'RECURRING',
          exempt: false,
        })
      ).data;
      setPreviewResult(res);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Preview failed', 'error');
    }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Card>
        <p style={{ marginTop: 0, color: 'var(--isp-muted)', fontSize: 13 }}>
          Default tenant-wide tax configuration (C-20). Frozen onto invoices at issuance. Partners inherit this config unless the Platform Owner enables <code>PARTNER_OVERRIDE</code> mode (C-29).
        </p>
        <form onSubmit={(e) => void handleSave(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center', marginBottom: 12 }}>
            <Input
              label="Tax Registration / NTN / VAT #"
              disabled={!canManageTax}
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
            />
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', paddingTop: 18, fontSize: 13 }}>
              <input
                type="checkbox"
                disabled={!canManageTax}
                checked={compound}
                onChange={(e) => setCompound(e.target.checked)}
              />
              Compound tax (stack by priority)
            </label>
          </div>
          {components.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginBottom: 10 }}>
              No tax components configured yet (0% tax).
            </div>
          ) : (
            components.map((c, idx) => (
              <div key={c.id} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: 8, marginBottom: 8, alignItems: 'end' }}>
                <Input
                  label={idx === 0 ? 'Name' : ''}
                  disabled={!canManageTax}
                  value={c.name}
                  onChange={(e) => setComponents((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                />
                <Input
                  label={idx === 0 ? 'Rate (bps, 100=1%)' : ''}
                  type="number"
                  disabled={!canManageTax}
                  value={String(c.rateBps)}
                  onChange={(e) =>
                    setComponents((p) => p.map((x, i) => (i === idx ? { ...x, rateBps: Number(e.target.value) || 0 } : x)))
                  }
                />
                <Select
                  label={idx === 0 ? 'Mode' : ''}
                  disabled={!canManageTax}
                  value={c.mode}
                  onChange={(e) =>
                    setComponents((p) =>
                      p.map((x, i) => (i === idx ? { ...x, mode: e.target.value as 'EXCLUSIVE' | 'INCLUSIVE' } : x)),
                    )
                  }
                  options={[
                    { value: 'EXCLUSIVE', label: 'Exclusive' },
                    { value: 'INCLUSIVE', label: 'Inclusive' },
                  ]}
                />
                <Input
                  label={idx === 0 ? 'Priority' : ''}
                  type="number"
                  disabled={!canManageTax}
                  value={String(c.priority)}
                  onChange={(e) =>
                    setComponents((p) => p.map((x, i) => (i === idx ? { ...x, priority: Number(e.target.value) || 0 } : x)))
                  }
                />
                {canManageTax ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    onClick={() => setComponents((p) => p.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            ))
          )}
          {canManageTax ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setComponents((p) => [
                    ...p,
                    {
                      id: `tax_${Date.now()}`,
                      name: 'GST',
                      rateBps: 1500,
                      mode: 'EXCLUSIVE',
                      priority: p.length + 1,
                      roundingMode: 'HALF_UP',
                      appliesTo: ['RECURRING', 'ONE_TIME', 'FEE'],
                    },
                  ])
                }
              >
                + Add Component
              </Button>
              <Button type="submit" size="sm">
                Save Tax Configuration
              </Button>
            </div>
          ) : null}
        </form>
      </Card>

      <Card>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Live Tax Preview</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
          <Input label="Amount (minor units)" type="number" value={previewAmt} onChange={(e) => setPreviewAmt(e.target.value)} />
          <Button type="button" size="sm" variant="secondary" onClick={() => void handlePreview()}>
            Preview Saved Tax
          </Button>
        </div>
        {previewResult ? (
          <div style={{ marginTop: 10, fontSize: 13 }}>
            <div>
              Mode: <Badge tone="info">{previewResult.taxMode}</Badge> · Net: <strong>{previewResult.netMinor}</strong> · Tax:{' '}
              <strong>{previewResult.taxMinor}</strong> · Total: <strong>{previewResult.totalMinor}</strong>
            </div>
            {previewResult.lines.length > 0 ? (
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {previewResult.lines.map((l, i) => (
                  <li key={`${l.name}-${i}`}>
                    {l.name} ({l.rateBps / 100}% {l.mode}): {l.taxMinor}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
