'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, LoadingState, Select, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { CURRENCY_OPTIONS, LOCALE_OPTIONS, TIMEZONE_OPTIONS } from '@/lib/constants';
import { t } from '@/lib/i18n';

interface SettingRow {
  key: string;
  value: unknown;
  isDefault: boolean;
}

interface SettingSaveResponse {
  data: {
    key: string;
    value: unknown;
    syncedWallets?: number;
    skippedWallets?: number;
  };
}

interface SettingMeta {
  title: string;
  description: string;
  group: 'regional' | 'billing' | 'security';
}

const SETTING_META: Record<string, SettingMeta> = {
  'tenant.currency': {
    title: 'Workspace Currency',
    description: 'Default currency for packages, invoices, and new partner wallets. Updating also syncs any empty (zero-balance) partner wallets.',
    group: 'regional',
  },
  'tenant.timezone': {
    title: 'Timezone',
    description: 'Used for billing cycles, due dates, daily reports, and time-based speed rules.',
    group: 'regional',
  },
  'tenant.locale': {
    title: 'Language & Format',
    description: 'Default display language and number/date formatting for this workspace.',
    group: 'regional',
  },
  'billing.currency_decimals': {
    title: 'Decimal Places',
    description: 'How many decimal places amounts use (for example 0 for PKR whole rupees, 2 for USD cents).',
    group: 'billing',
  },
  'billing.enforce_price_step': {
    title: 'Round Suggested Prices',
    description: 'When turned on, prorated customer prices are rounded to the step size below.',
    group: 'billing',
  },
  'billing.price_step': {
    title: 'Price Rounding Step',
    description: 'Rounding unit in minor currency units (for example 10 rounds PKR 1,083 to 1,080).',
    group: 'billing',
  },
  'partner.rate_grandfathering_policy': {
    title: 'Partner Rate Change Rule',
    description: 'Choose whether existing partner rates stay unchanged until migrated, or update on the next renewal.',
    group: 'billing',
  },
  'org.require_mfa': {
    title: 'Require Two-Step Verification (MFA)',
    description: 'Ask all staff in this workspace to verify logins with an authenticator app.',
    group: 'security',
  },
};

const MODULE_META: Record<string, { title: string; description: string }> = {
  crm: { title: 'Subscriber CRM', description: 'Customer profiles, services, notes, documents, and import/export.' },
  billing: { title: 'Billing & Invoicing', description: 'Subscriptions, renewal notices, invoices, payments, and ledger.' },
  radius: { title: 'RADIUS & Policies', description: 'Speed policies, time-based allocations, and future router sync.' },
  partners: { title: 'Partners & Resellers', description: 'Franchise, Dealer, and Sub-Dealer hierarchy, rates, and wallets.' },
  ftth: { title: 'FTTH / Fiber Inventory', description: 'Future fiber/ONT asset and optical network management.' },
  api: { title: 'API Access', description: 'External integrations and programmatic webhook/API access.' },
};

function SettingsContent({
  canManage,
  canReadTax,
  canManageTax,
}: {
  canManage: boolean;
  canReadTax: boolean;
  canManageTax: boolean;
}) {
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
      const res = await api.put<SettingSaveResponse>(`/settings/${key}`, { value });
      await qc.invalidateQueries({ queryKey: ['settings'] });
      if (key === 'tenant.currency') {
        await qc.invalidateQueries({ queryKey: ['partners'] });
        await qc.invalidateQueries({ queryKey: ['packages'] });
        const synced = res.data.syncedWallets ?? 0;
        const skipped = res.data.skippedWallets ?? 0;
        const extra =
          synced > 0 || skipped > 0
            ? ` (${synced} empty partner wallet(s) synced${skipped > 0 ? `, ${skipped} with balance kept unchanged` : ''}).`
            : '.';
        toast.push(`Workspace currency updated to ${String(value)}${extra}`, 'success');
      } else {
        const label = SETTING_META[key]?.title ?? key;
        toast.push(`${label} saved.`, 'success');
      }
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function toggleModule(mod: string, nextValue: boolean) {
    try {
      await api.put(`/settings/entitlements/${mod}`, { value: nextValue });
      await qc.invalidateQueries({ queryKey: ['settings', 'entitlements'] });
      const label = MODULE_META[mod]?.title ?? mod.toUpperCase();
      toast.push(`${label} ${nextValue ? 'enabled' : 'turned off'}.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to update module', 'error');
    }
  }

  const rows = settingsQuery.data ?? [];
  const regionalRows = rows.filter((r) => (SETTING_META[r.key]?.group ?? 'regional') === 'regional');
  const billingRows = rows.filter((r) => SETTING_META[r.key]?.group === 'billing');
  const securityRows = rows.filter((r) => SETTING_META[r.key]?.group === 'security');

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0 }}>{t.settings.title}</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Manage currency, billing rules, tax, branches, areas, and activity history.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/branches">
            <Button type="button" size="sm" variant="secondary">Branches</Button>
          </Link>
          <Link href="/areas">
            <Button type="button" size="sm" variant="secondary">Areas</Button>
          </Link>
          <Link href="/audit">
            <Button type="button" size="sm" variant="secondary">Activity Log</Button>
          </Link>
        </div>
      </div>
      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'tenant', label: 'General' },
          ...(canReadTax ? [{ id: 'tax', label: 'Tax & VAT' }] : []),
          { id: 'entitlements', label: 'Modules' },
          { id: 'secrets', label: 'Secret Keys' },
        ]}
      />

      {tab === 'tenant' ? (
        settingsQuery.isLoading ? (
          <LoadingState />
        ) : settingsQuery.isError ? (
          <ErrorState message="Could not load settings." onRetry={() => void settingsQuery.refetch()} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <SettingsSection
              title="General & Regional"
              subtitle="Currency, timezone, and language defaults for this ISP workspace."
              rows={regionalRows}
              canManage={canManage}
              onSave={saveSetting}
            />
            <SettingsSection
              title="Billing & Pricing Rules"
              subtitle="Decimal precision, price rounding, and partner rate behavior."
              rows={billingRows}
              canManage={canManage}
              onSave={saveSetting}
            />
            <SettingsSection
              title="Security"
              subtitle="Authentication rules for staff accounts."
              rows={securityRows}
              canManage={canManage}
              onSave={saveSetting}
            />
          </div>
        )
      ) : null}

      {tab === 'entitlements' ? (
        entQuery.isLoading ? (
          <LoadingState />
        ) : entQuery.isError ? (
          <ErrorState message="Could not load modules." onRetry={() => void entQuery.refetch()} />
        ) : (
          <div className="isp-grid">
            {Object.entries(entQuery.data ?? {}).map(([mod, enabled]) => {
              const info = MODULE_META[mod] ?? { title: mod.toUpperCase(), description: '' };
              return (
                <Card key={mod}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong>{info.title}</strong>
                    <Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? 'On' : 'Off'}</Badge>
                  </div>
                  {info.description ? (
                    <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--isp-muted)' }}>{info.description}</p>
                  ) : null}
                  {canManage ? (
                    <div style={{ marginTop: 12 }}>
                      <Button
                        type="button"
                        variant={enabled ? 'secondary' : 'primary'}
                        size="sm"
                        onClick={() => void toggleModule(mod, !enabled)}
                      >
                        {enabled ? 'Turn Off' : 'Turn On'}
                      </Button>
                    </div>
                  ) : null}
                </Card>
              );
            })}
          </div>
        )
      ) : null}

      {tab === 'tax' && canReadTax ? <TaxSettingsTab canManageTax={canManageTax} /> : null}

      {tab === 'secrets' ? (
        <Card>
          <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>External Secret References</h2>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--isp-muted)' }}>
            For security, passwords and API keys are never stored directly here. Save only a reference pointer such as{' '}
            <code>env:SMTP_PASSWORD</code>, <code>vault:path/key</code>, or <code>kms:key-id</code>.
          </p>
          <div style={{ maxWidth: 480 }}>
            <Input
              label="Setting Name"
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder="smtp.password"
            />
            <Input
              label="Reference Pointer"
              value={secretRef}
              onChange={(e) => setSecretRef(e.target.value)}
              placeholder="env:SMTP_PASSWORD"
            />
            {canManage ? (
              <Button type="button" onClick={() => void saveSetting(secretKey, secretRef)}>
                Save Reference
              </Button>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function SettingsSection({
  title,
  subtitle,
  rows,
  canManage,
  onSave,
}: {
  title: string;
  subtitle: string;
  rows: SettingRow[];
  canManage: boolean;
  onSave: (key: string, value: unknown) => Promise<void>;
}) {
  if (rows.length === 0) return null;
  return (
    <Card>
      <h2 style={{ margin: '0 0 2px', fontSize: 16 }}>{title}</h2>
      <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--isp-muted)' }}>{subtitle}</p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {rows.map((s) => (
          <SettingEditor key={s.key} row={s} canManage={canManage} onSave={onSave} />
        ))}
      </div>
    </Card>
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
  const meta = SETTING_META[row.key] ?? { title: row.key, description: '', group: 'regional' };
  const isBool = typeof row.value === 'boolean';
  const isNum = typeof row.value === 'number';
  const [val, setVal] = React.useState(String(row.value));
  const toast = useToast();

  React.useEffect(() => {
    setVal(String(row.value));
  }, [row.value]);

  function handleSave() {
    if (isNum) {
      const parsed = Number(val);
      if (!Number.isFinite(parsed)) {
        toast.push(`Enter a valid number for ${meta.title}.`, 'error');
        return;
      }
      void onSave(row.key, parsed);
      return;
    }
    void onSave(row.key, val);
  }

  let control: React.ReactNode;
  if (isBool) {
    control = (
      <Button
        type="button"
        variant={row.value ? 'primary' : 'secondary'}
        size="sm"
        disabled={!canManage}
        onClick={() => void onSave(row.key, !row.value)}
      >
        {row.value ? 'On — Click to turn off' : 'Off — Click to turn on'}
      </Button>
    );
  } else if (row.key === 'tenant.currency') {
    control = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select
          className="isp-select"
          style={{ width: 250 }}
          disabled={!canManage}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          aria-label={meta.title}
        >
          {CURRENCY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {canManage ? (
          <Button type="button" size="sm" onClick={handleSave}>
            Save
          </Button>
        ) : null}
      </div>
    );
  } else if (row.key === 'tenant.timezone') {
    const known = TIMEZONE_OPTIONS.some((o) => o.value === val);
    control = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select
          className="isp-select"
          style={{ width: 250 }}
          disabled={!canManage}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          aria-label={meta.title}
        >
          {!known ? <option value={val}>{val}</option> : null}
          {TIMEZONE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {canManage ? (
          <Button type="button" size="sm" onClick={handleSave}>
            Save
          </Button>
        ) : null}
      </div>
    );
  } else if (row.key === 'tenant.locale') {
    const known = LOCALE_OPTIONS.some((o) => o.value === val);
    control = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select
          className="isp-select"
          style={{ width: 250 }}
          disabled={!canManage}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          aria-label={meta.title}
        >
          {!known ? <option value={val}>{val}</option> : null}
          {LOCALE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {canManage ? (
          <Button type="button" size="sm" onClick={handleSave}>
            Save
          </Button>
        ) : null}
      </div>
    );
  } else if (row.key === 'billing.currency_decimals') {
    control = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select
          className="isp-select"
          style={{ width: 250 }}
          disabled={!canManage}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          aria-label={meta.title}
        >
          <option value="0">0 decimals (whole units, e.g. PKR 1500)</option>
          <option value="2">2 decimals (cents, e.g. USD 15.00)</option>
          <option value="3">3 decimals</option>
          <option value="4">4 decimals</option>
        </select>
        {canManage ? (
          <Button type="button" size="sm" onClick={handleSave}>
            Save
          </Button>
        ) : null}
      </div>
    );
  } else if (row.key === 'partner.rate_grandfathering_policy') {
    control = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select
          className="isp-select"
          style={{ width: 250 }}
          disabled={!canManage}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          aria-label={meta.title}
        >
          <option value="GRANDFATHER_UNTIL_MIGRATION">Keep current rates until migrated</option>
          <option value="NEXT_RENEWAL">Apply new rates on next renewal</option>
        </select>
        {canManage ? (
          <Button type="button" size="sm" onClick={handleSave}>
            Save
          </Button>
        ) : null}
      </div>
    );
  } else {
    control = (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          className="isp-input"
          style={{ width: 160 }}
          type={isNum ? 'number' : 'text'}
          disabled={!canManage}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          aria-label={meta.title}
        />
        {canManage ? (
          <Button type="button" size="sm" onClick={handleSave}>
            Save
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
        flexWrap: 'wrap',
        paddingTop: 12,
        borderTop: '1px solid var(--isp-border)',
      }}
    >
      <div style={{ maxWidth: 520 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong style={{ fontSize: 14 }}>{meta.title}</strong>
          {row.isDefault ? <Badge tone="neutral">Default</Badge> : <Badge tone="success">Customized</Badge>}
        </div>
        {meta.description ? (
          <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginTop: 2 }}>{meta.description}</div>
        ) : null}
      </div>
      {control}
    </div>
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
      (
        await api.get<{
          data: { registrationNumber: string | null; compound: boolean; components: TaxComponent[] };
        }>('/billing/tax-config')
      ).data,
  });

  React.useEffect(() => {
    if (taxQuery.data) {
      setRegistrationNumber(taxQuery.data.registrationNumber ?? '');
      setCompound(Boolean(taxQuery.data.compound));
      setComponents(taxQuery.data.components ?? []);
    }
  }, [taxQuery.data]);

  if (taxQuery.isLoading) return <LoadingState />;
  if (taxQuery.isError)
    return <ErrorState message="Could not load tax settings." onRetry={() => void taxQuery.refetch()} />;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.put('/billing/tax-config', {
        registrationNumber: registrationNumber.trim() || null,
        compound,
        components,
      });
      await qc.invalidateQueries({ queryKey: ['billing', 'tax-config'] });
      toast.push('Tax settings saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save tax settings', 'error');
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
        <h2 style={{ margin: '0 0 4px', fontSize: 16 }}>Default Tax &amp; VAT Setup</h2>
        <p style={{ margin: '0 0 14px', color: 'var(--isp-muted)', fontSize: 13 }}>
          Applied automatically when invoices are issued. Past invoices always keep the tax rate that was active when
          they were created.
        </p>
        <form onSubmit={(e) => void handleSave(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center', marginBottom: 12 }}>
            <Input
              label="Tax Registration / NTN / VAT Number"
              disabled={!canManageTax}
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="Optional"
            />
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', paddingTop: 18, fontSize: 13 }}>
              <input
                type="checkbox"
                disabled={!canManageTax}
                checked={compound}
                onChange={(e) => setCompound(e.target.checked)}
              />
              Apply taxes one on top of another (compound)
            </label>
          </div>
          {components.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginBottom: 10 }}>
              No taxes added yet (0% tax on invoices).
            </div>
          ) : (
            components.map((c, idx) => (
              <div
                key={c.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '2fr 1fr 1fr 1fr auto',
                  gap: 8,
                  marginBottom: 8,
                  alignItems: 'end',
                }}
              >
                <Input
                  label={idx === 0 ? 'Tax Name' : ''}
                  disabled={!canManageTax}
                  value={c.name}
                  onChange={(e) =>
                    setComponents((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                  }
                  placeholder="GST / VAT"
                />
                <Input
                  label={idx === 0 ? 'Rate (%)' : ''}
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  disabled={!canManageTax}
                  value={String(c.rateBps / 100)}
                  onChange={(e) =>
                    setComponents((p) =>
                      p.map((x, i) =>
                        i === idx ? { ...x, rateBps: Math.round((Number(e.target.value) || 0) * 100) } : x,
                      ),
                    )
                  }
                />
                <Select
                  label={idx === 0 ? 'Included or Added' : ''}
                  disabled={!canManageTax}
                  value={c.mode}
                  onChange={(e) =>
                    setComponents((p) =>
                      p.map((x, i) => (i === idx ? { ...x, mode: e.target.value as 'EXCLUSIVE' | 'INCLUSIVE' } : x)),
                    )
                  }
                  options={[
                    { value: 'EXCLUSIVE', label: 'Added on top' },
                    { value: 'INCLUSIVE', label: 'Included in price' },
                  ]}
                />
                <Input
                  label={idx === 0 ? 'Order' : ''}
                  type="number"
                  disabled={!canManageTax}
                  value={String(c.priority)}
                  onChange={(e) =>
                    setComponents((p) =>
                      p.map((x, i) => (i === idx ? { ...x, priority: Number(e.target.value) || 0 } : x)),
                    )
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
                + Add Tax
              </Button>
              <Button type="submit" size="sm">
                Save Tax Settings
              </Button>
            </div>
          ) : null}
        </form>
      </Card>

      <Card>
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Test Tax Calculation</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
          <Input
            label="Sample Amount"
            type="number"
            value={previewAmt}
            onChange={(e) => setPreviewAmt(e.target.value)}
          />
          <Button type="button" size="sm" variant="secondary" onClick={() => void handlePreview()}>
            Calculate
          </Button>
        </div>
        {previewResult ? (
          <div style={{ marginTop: 10, fontSize: 13 }}>
            <div>
              Mode: <Badge tone="info">{previewResult.taxMode}</Badge> · Subtotal:{' '}
              <strong>{previewResult.netMinor}</strong> · Tax: <strong>{previewResult.taxMinor}</strong> · Total:{' '}
              <strong>{previewResult.totalMinor}</strong>
            </div>
            {previewResult.lines.length > 0 ? (
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {previewResult.lines.map((l, i) => (
                  <li key={`${l.name}-${i}`}>
                    {l.name} ({l.rateBps / 100}% {l.mode === 'INCLUSIVE' ? 'included' : 'added'}): {l.taxMinor}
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
