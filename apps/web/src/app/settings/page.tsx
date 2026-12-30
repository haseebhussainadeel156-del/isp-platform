'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, LoadingState, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface SettingRow {
  key: string;
  value: unknown;
  isDefault: boolean;
}

function SettingsContent({ canManage }: { canManage: boolean }) {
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
    <AppShell>{(me) => <SettingsContent canManage={me.permissions.includes('system.settings.manage')} />}</AppShell>
  );
}
