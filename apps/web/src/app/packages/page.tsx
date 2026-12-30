'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { CURRENCY_OPTIONS } from '@/lib/constants';
import { t } from '@/lib/i18n';

interface PackageVersionRow {
  id: string;
  versionNumber: number;
  state: string;
  applyMode: string;
  billingCycleType: string;
  billingCycleDays: number | null;
  downloadKbps: number;
  uploadKbps: number;
  currency: string;
  standardRetailMinor: string;
  baseCostMinor: string;
  quotaExhaustionBehavior: string;
  snapshot: unknown;
  publishedAt: string | null;
}

interface PackageRow {
  id: string;
  code: string;
  name: string;
  serviceType: string;
  visibility: string;
  enabled: boolean;
  archivedAt: string | null;
  latestVersionNumber: number;
  publishedVersionId: string | null;
  versions: PackageVersionRow[];
}

function PackagesContent({ canCreate, canUpdate }: { canCreate: boolean; canUpdate: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [selectedPkg, setSelectedPkg] = React.useState<PackageRow | null>(null);

  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [serviceType, setServiceType] = React.useState('PPPOE');
  const [billingCycleType, setBillingCycleType] = React.useState('CALENDAR_MONTH');
  const [downloadKbps, setDownloadKbps] = React.useState('50000');
  const [uploadKbps, setUploadKbps] = React.useState('25000');
  const [currency, setCurrency] = React.useState('USD');
  const [standardRetailMinor, setStandardRetailMinor] = React.useState('4000');
  const [baseCostMinor, setBaseCostMinor] = React.useState('1500');
  const [taxFormula, setTaxFormula] = React.useState('');

  const [newVerRetail, setNewVerRetail] = React.useState('');
  const [newVerDown, setNewVerDown] = React.useState('');
  const [newVerNotes, setNewVerNotes] = React.useState('');

  const query = useQuery({
    queryKey: ['packages'],
    queryFn: async () => (await api.get<{ data: PackageRow[] }>('/packages')).data,
  });

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ['packages'] });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const taxFeeRules = taxFormula.trim()
        ? [
            {
              id: 'tax-formula-1',
              name: 'Formula Tax',
              kind: 'TAX',
              mode: 'FORMULA',
              formula: taxFormula.trim(),
              taxable: true,
              order: 1,
            },
          ]
        : [];
      await api.post('/packages', {
        name,
        code,
        serviceType,
        version: {
          billingCycleType,
          billingCycleDays: billingCycleType === 'FIXED_DAYS' ? 30 : null,
          downloadKbps: Number(downloadKbps),
          uploadKbps: Number(uploadKbps),
          currency,
          standardRetailMinor: Number(standardRetailMinor),
          baseCostMinor: Number(baseCostMinor),
          taxFeeRules,
        },
      });
      setOpen(false);
      setName('');
      setCode('');
      setTaxFormula('');
      await refresh();
      toast.push('Package created (draft v1).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to create package', 'error');
    }
  }

  async function handlePublish(pkgId: string, versionId: string) {
    try {
      await api.post(`/packages/${pkgId}/versions/${versionId}/publish`);
      await refresh();
      const updated = (await api.get<{ data: PackageRow }>(`/packages/${pkgId}`)).data;
      setSelectedPkg(updated);
      toast.push('Version published and snapshot frozen.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Publish failed', 'error');
    }
  }

  async function handleCreateVersion(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPkg) return;
    try {
      const payload: Record<string, unknown> = { changeNotes: newVerNotes || null };
      if (newVerRetail.trim()) payload.standardRetailMinor = Number(newVerRetail);
      if (newVerDown.trim()) payload.downloadKbps = Number(newVerDown);
      await api.post(`/packages/${selectedPkg.id}/versions`, payload);
      setNewVerRetail('');
      setNewVerDown('');
      setNewVerNotes('');
      await refresh();
      const updated = (await api.get<{ data: PackageRow }>(`/packages/${selectedPkg.id}`)).data;
      setSelectedPkg(updated);
      toast.push('New draft version created. Published snapshot unchanged.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Version creation failed', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.packages.title}</h1>
        {canCreate ? (
          <Button type="button" onClick={() => setOpen(true)}>
            {t.packages.createPackage}
          </Button>
        ) : null}
      </div>

      {query.isError ? (
        <ErrorState message="Could not load packages." onRetry={() => void query.refetch()} />
      ) : (
        <Table
          loading={query.isLoading}
          rows={query.data ?? []}
          emptyText="No packages yet."
          columns={[
            { key: 'name', header: 'Name', render: (p) => <strong>{p.name}</strong> },
            { key: 'code', header: 'Code', render: (p) => p.code },
            { key: 'type', header: 'Service', render: (p) => <Badge tone="info">{p.serviceType}</Badge> },
            { key: 'latest', header: 'Versions', render: (p) => `v${p.latestVersionNumber}` },
            {
              key: 'status',
              header: 'Published',
              render: (p) =>
                p.publishedVersionId ? <Badge tone="success">Published</Badge> : <Badge tone="warning">Draft only</Badge>,
            },
            {
              key: 'actions',
              header: '',
              render: (p) => (
                <Button type="button" size="sm" variant="secondary" onClick={() => setSelectedPkg(p)}>
                  Versions
                </Button>
              ),
            },
          ]}
        />
      )}

      {selectedPkg ? (
        <div style={{ marginTop: 16 }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 17 }}>
              {selectedPkg.name} ({selectedPkg.code}) — Version History
            </h2>
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedPkg(null)}>
              Close
            </Button>
          </div>
          <Table
            rows={selectedPkg.versions}
            columns={[
              { key: 'ver', header: 'Version', render: (v) => `v${v.versionNumber}` },
              {
                key: 'state',
                header: 'State',
                render: (v) => (
                  <Badge tone={v.state === 'PUBLISHED' ? 'success' : v.state === 'DRAFT' ? 'warning' : 'neutral'}>
                    {v.state}
                  </Badge>
                ),
              },
              { key: 'rate', header: 'Rate', render: (v) => `${v.downloadKbps}/${v.uploadKbps} kbps` },
              { key: 'price', header: 'Retail (minor)', render: (v) => `${v.currency} ${v.standardRetailMinor}` },
              { key: 'cycle', header: 'Cycle', render: (v) => v.billingCycleType },
              {
                key: 'act',
                header: '',
                render: (v) =>
                  canUpdate && v.state === 'DRAFT' ? (
                    <Button type="button" size="sm" onClick={() => void handlePublish(selectedPkg.id, v.id)}>
                      Publish
                    </Button>
                  ) : v.snapshot ? (
                    <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Snapshot frozen</span>
                  ) : null,
              },
            ]}
          />
          {canUpdate ? (
            <form onSubmit={(e) => void handleCreateVersion(e)} style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: 14, marginBottom: 8 }}>Create New Draft Version</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <Input
                  label="New Retail (minor)"
                  type="number"
                  value={newVerRetail}
                  onChange={(e) => setNewVerRetail(e.target.value)}
                  placeholder="Optional"
                />
                <Input
                  label="New Download kbps"
                  type="number"
                  value={newVerDown}
                  onChange={(e) => setNewVerDown(e.target.value)}
                  placeholder="Optional"
                />
                <Input
                  label="Change notes"
                  value={newVerNotes}
                  onChange={(e) => setNewVerNotes(e.target.value)}
                  placeholder="Price update"
                />
              </div>
              <Button type="submit" size="sm">
                Create Draft Version
              </Button>
            </form>
          ) : null}
        </Card>
        </div>
      ) : null}

      <Modal open={open} title={t.packages.createPackage} onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
          <Input label="Package Name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Code" required placeholder="HOME-50M" value={code} onChange={(e) => setCode(e.target.value)} />
          <Select
            label="Service Type"
            value={serviceType}
            onChange={(e) => setServiceType(e.target.value)}
            options={[
              { value: 'PPPOE', label: 'PPPoE' },
              { value: 'HOTSPOT', label: 'Hotspot' },
              { value: 'FTTH', label: 'FTTH' },
              { value: 'STATIC_IP', label: 'Static IP' },
              { value: 'DHCP', label: 'DHCP' },
            ]}
          />
          <Select
            label="Billing Cycle"
            value={billingCycleType}
            onChange={(e) => setBillingCycleType(e.target.value)}
            options={[
              { value: 'CALENDAR_MONTH', label: 'Calendar Month' },
              { value: 'FIXED_DAYS', label: 'Fixed Days' },
              { value: 'FIXED_DATE_EXPIRY', label: 'Fixed Date Expiry' },
            ]}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Input label="Download (kbps)" type="number" required value={downloadKbps} onChange={(e) => setDownloadKbps(e.target.value)} />
            <Input label="Upload (kbps)" type="number" required value={uploadKbps} onChange={(e) => setUploadKbps(e.target.value)} />
            <Select
              label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              options={CURRENCY_OPTIONS.map((c) => ({ value: c.value, label: c.label }))}
            />
            <Input label="Standard Retail (minor)" type="number" required value={standardRetailMinor} onChange={(e) => setStandardRetailMinor(e.target.value)} />
            <Input label="Base Cost (minor)" type="number" required value={baseCostMinor} onChange={(e) => setBaseCostMinor(e.target.value)} />
          </div>
          <Input
            label="Optional Tax Formula (allow-listed)"
            placeholder="subtotal * 0.15"
            value={taxFormula}
            onChange={(e) => setTaxFormula(e.target.value)}
            helperText="Allowed: subtotal, quantity, unit_price, discount, base, tax, fee, min/max/round/floor/ceil/abs"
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

export default function PackagesPage() {
  return (
    <AppShell>
      {(me) => (
        <PackagesContent
          canCreate={me.permissions.includes('catalog.package.create')}
          canUpdate={me.permissions.includes('catalog.package.update')}
        />
      )}
    </AppShell>
  );
}
