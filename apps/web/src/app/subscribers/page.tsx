'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface SubscriberRow {
  id: string;
  reference: string;
  displayName: string;
  type: string;
  phone: string;
  email: string | null;
  status: string;
  serviceCount: number;
  createdAt: string;
}

interface PackageOption {
  id: string;
  name: string;
  code: string;
}

interface DuplicateMatch {
  subscriberId: string;
  reference: string;
  displayName: string;
  matchedOn: string[];
}

function SubscribersContent({ canCreate, canOverrideDupe }: { canCreate: boolean; canOverrideDupe: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [search, setSearch] = React.useState(searchParams.get('q') ?? '');
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (search.trim()) params.set('q', search);
    else params.delete('q');
    const qs = params.toString();
    const target = qs ? `${pathname}?${qs}` : pathname;
    const current = searchParams.toString() ? `${pathname}?${searchParams.toString()}` : pathname;
    if (target !== current) router.replace(target, { scroll: false });
  }, [search, pathname, router, searchParams]);

  const [displayName, setDisplayName] = React.useState('');
  const [type, setType] = React.useState('INDIVIDUAL');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [identityNumber, setIdentityNumber] = React.useState('');
  const [line1, setLine1] = React.useState('');
  const [city, setCity] = React.useState('');
  const [billingType, setBillingType] = React.useState('PREPAID');
  const [branchId, setBranchId] = React.useState('');
  const [areaId, setAreaId] = React.useState('');
  const [packageId, setPackageId] = React.useState('');
  const [partnerRef, setPartnerRef] = React.useState('');
  const [connectionType, setConnectionType] = React.useState('PPPOE');
  const [username, setUsername] = React.useState('');
  const [credentialRef, setCredentialRef] = React.useState('');
  const [dupes, setDupes] = React.useState<DuplicateMatch[]>([]);
  const [overrideReason, setOverrideReason] = React.useState('');

  const listQuery = useQuery({
    queryKey: ['subscribers', search],
    queryFn: async () => (await api.get<{ data: SubscriberRow[] }>('/subscribers', { q: search || undefined })).data,
  });

  const packagesQuery = useQuery({
    queryKey: ['packages', 'for-sub'],
    enabled: open,
    queryFn: async () => (await api.get<{ data: PackageOption[] }>('/packages')).data,
  });
  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-sub'],
    enabled: open,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/branches?limit=100')).data,
  });
  const areasQuery = useQuery({
    queryKey: ['areas', 'for-sub', branchId],
    enabled: open,
    queryFn: async () =>
      (
        await api.get<{ data: Array<{ id: string; name: string; code: string; branchId: string | null }> }>(
          branchId ? `/areas?branchId=${branchId}` : '/areas',
        )
      ).data,
  });
  const partnersQuery = useQuery({
    queryKey: ['partners', 'for-sub'],
    enabled: open,
    queryFn: async () =>
      (
        await api.get<{
          data: Array<{ id: string; name: string; code: string; tier: string; branchId: string | null }>;
        }>('/partners')
      ).data,
  });
  const filteredPartners = React.useMemo(() => {
    const all = partnersQuery.data ?? [];
    if (!branchId) return all;
    return all.filter((p) => !p.branchId || p.branchId === branchId);
  }, [partnersQuery.data, branchId]);
  const partnerAssignmentsQuery = useQuery({
    queryKey: ['partners', 'assignments', partnerRef],
    enabled: open && Boolean(partnerRef),
    queryFn: async () =>
      (
        await api.get<{
          data: { assignments: Array<{ packageId: string; effectiveTo: string | null }> };
        }>(`/partners/${partnerRef}/assignments`)
      ).data,
  });
  const partnerControlsQuery = useQuery({
    queryKey: ['partners', 'controls', partnerRef],
    enabled: open && Boolean(partnerRef),
    queryFn: async () =>
      (
        await api.get<{ data: { controls: { allowSetPackage: boolean } } }>(`/partners/${partnerRef}/controls`)
      ).data.controls,
  });
  const canAssignInitialPackage = !partnerRef || Boolean(partnerControlsQuery.data?.allowSetPackage);
  const availablePackages = React.useMemo(() => {
    const allPkgs = packagesQuery.data ?? [];
    if (!partnerRef) return allPkgs;
    const now = new Date();
    const allowedIds = new Set(
      (partnerAssignmentsQuery.data?.assignments ?? [])
        .filter((a) => !a.effectiveTo || new Date(a.effectiveTo) > now)
        .map((a) => a.packageId),
    );
    return allPkgs.filter((p) => allowedIds.has(p.id));
  }, [packagesQuery.data, partnerRef, partnerAssignmentsQuery.data]);

  async function handleCheckDupes() {
    try {
      const res = (
        await api.post<{ data: { matches: DuplicateMatch[] } }>('/subscribers/duplicate-check', {
          phone,
          email: email || null,
          identityNumber: identityNumber || null,
          username: username || null,
        })
      ).data;
      setDupes(res.matches);
      if (res.matches.length === 0) toast.push('No duplicates detected.', 'success');
      else toast.push(`Found ${res.matches.length} possible duplicate(s).`, 'info');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Duplicate check failed', 'error');
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const body: Record<string, unknown> = {
        displayName,
        type,
        phone,
        email: email || null,
        identityNumber: identityNumber || null,
        billingType,
        ...(branchId ? { branchId } : {}),
        areaId: areaId || null,
        partnerRef: partnerRef || null,
        installAddress: line1 || city ? { line1, city } : null,
        duplicateOverride: dupes.length > 0 && Boolean(overrideReason.trim()),
        duplicateOverrideReason: overrideReason.trim() || null,
      };
      if (username.trim() && !packageId) {
        toast.push('Select an Initial Package to assign the PPPoE username, or clear the username field.', 'error');
        return;
      }
      if (packageId && !username.trim()) {
        toast.push('Enter a PPPoE / Service Username for the selected package.', 'error');
        return;
      }
      if (packageId && username.trim()) {
        body.service = {
          packageId,
          connectionType,
          username: username.trim(),
          credentialRef: credentialRef.trim() || null,
          requestActivation: true,
          invoiceBehavior: 'NONE_PHASE_2',
        };
      }
      await api.post('/subscribers', body);
      setOpen(false);
      setDisplayName('');
      setPhone('');
      setEmail('');
      setIdentityNumber('');
      setLine1('');
      setCity('');
      setBranchId('');
      setAreaId('');
      setPackageId('');
      setPartnerRef('');
      setConnectionType('PPPOE');
      setUsername('');
      setCredentialRef('');
      setDupes([]);
      setOverrideReason('');
      await qc.invalidateQueries({ queryKey: ['subscribers'] });
      toast.push('Customer created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not create customer.', 'error');
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0 }}>Customers</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Manage customers, assign packages, activate plans, and track payments.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/bulk-jobs">
            <Button type="button" variant="secondary">Bulk actions</Button>
          </Link>
          <Link href="/imports">
            <Button type="button" variant="secondary">Import / Export</Button>
          </Link>
          {canCreate ? (
            <Button type="button" onClick={() => setOpen(true)}>
              + Add customer
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <Input
          label="Search customers"
          placeholder="Name, reference, phone, or email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Card>

      <div style={{ marginTop: 16 }}>
        {listQuery.isError ? (
          <ErrorState message="Could not load customers." onRetry={() => void listQuery.refetch()} />
        ) : (
          <Table
            loading={listQuery.isLoading}
            rows={listQuery.data ?? []}
            emptyText="No customers found."
            columns={[
              {
                key: 'ref',
                header: 'Reference',
                render: (s) => (
                  <Link href={`/subscribers/${s.id}`} style={{ color: 'var(--isp-primary)', fontWeight: 600 }}>
                    {s.reference}
                  </Link>
                ),
              },
              { key: 'name', header: 'Name', render: (s) => <strong>{s.displayName}</strong> },
              { key: 'phone', header: 'Phone', render: (s) => s.phone },
              { key: 'services', header: 'Services', render: (s) => s.serviceCount },
              {
                key: 'status',
                header: 'Status',
                render: (s) => (
                  <Badge
                    tone={
                      s.status === 'ACTIVE'
                        ? 'success'
                        : s.status === 'SUSPENDED'
                          ? 'warning'
                          : s.status === 'TERMINATED'
                            ? 'danger'
                            : 'neutral'
                    }
                  >
                    {s.status}
                  </Badge>
                ),
              },
            ]}
          />
        )}
      </div>

      <Modal open={open} title="New Subscriber Wizard" onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Input label="Display Name" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            <Select
              label="Type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              options={[
                { value: 'INDIVIDUAL', label: 'Individual' },
                { value: 'BUSINESS', label: 'Business' },
              ]}
            />
            <Input label="Phone" required value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input label="Identity Number" value={identityNumber} onChange={(e) => setIdentityNumber(e.target.value)} />
            <Select
              label="Billing Type"
              value={billingType}
              onChange={(e) => setBillingType(e.target.value)}
              options={[
                { value: 'PREPAID', label: 'Prepaid' },
                { value: 'POSTPAID', label: 'Postpaid' },
              ]}
            />
            <Input label="Install Address" value={line1} onChange={(e) => setLine1(e.target.value)} />
            <Input label="City" value={city} onChange={(e) => setCity(e.target.value)} />
            {(branchesQuery.data ?? []).length > 0 ? (
              <Select
                label="Branch"
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                  setAreaId('');
                  setPartnerRef('');
                  setPackageId('');
                }}
                options={[
                  { value: '', label: '(Default / own branch)' },
                  ...(branchesQuery.data ?? []).map((b) => ({
                    value: b.id,
                    label: `${b.name} (${b.code})`,
                  })),
                ]}
              />
            ) : null}
            <Select
              label="Service Area (optional)"
              value={areaId}
              onChange={(e) => setAreaId(e.target.value)}
              options={[
                { value: '', label: '(No area selected)' },
                ...(areasQuery.data ?? []).map((a) => ({
                  value: a.id,
                  label: `${a.name} (${a.code})`,
                })),
              ]}
            />
            <Select
              label="Assigned Partner (optional)"
              value={partnerRef}
              onChange={(e) => {
                setPartnerRef(e.target.value);
                setPackageId('');
              }}
              options={[
                { value: '', label: '(Direct ISP customer)' },
                ...filteredPartners.map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.tier} · ${p.code})`,
                })),
              ]}
            />
            {canAssignInitialPackage ? (
              <Select
                label="Initial Package (optional)"
                value={packageId}
                onChange={(e) => setPackageId(e.target.value)}
                options={[
                  {
                    value: '',
                    label:
                      partnerRef && availablePackages.length === 0
                        ? '(No packages assigned to this partner)'
                        : '(No service yet)',
                  },
                  ...availablePackages.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
                ]}
              />
            ) : (
              <div style={{ fontSize: 12, color: 'var(--isp-text-muted)', alignSelf: 'center', padding: '6px 0' }}>
                Assign / Change Package is turned Off for this partner.
              </div>
            )}
            <Select
              label="Connection Type"
              value={connectionType}
              onChange={(e) => setConnectionType(e.target.value)}
              options={[
                { value: 'PPPOE', label: 'PPPoE' },
                { value: 'HOTSPOT', label: 'Hotspot' },
                { value: 'FTTH', label: 'FTTH' },
                { value: 'STATIC_IP', label: 'Static IP' },
                { value: 'DHCP', label: 'DHCP' },
              ]}
            />
            <Input
              label="PPPoE / Service Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="alice.ppp"
              helperText="Required when an initial package is selected"
            />
            <Input
              label="PPPoE Password / Secret Ref (optional)"
              type="password"
              value={credentialRef}
              onChange={(e) => setCredentialRef(e.target.value)}
              placeholder="Write-only credential"
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '10px 0' }}>
            <Button type="button" size="sm" variant="secondary" onClick={() => void handleCheckDupes()}>
              Check Duplicates
            </Button>
          </div>

          {dupes.length > 0 ? (
            <div style={{ padding: 10, border: '1px solid var(--isp-warning)', borderRadius: 6, marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>Possible duplicates found:</strong>
              <ul style={{ margin: '6px 0', paddingLeft: 18, fontSize: 12 }}>
                {dupes.map((d) => (
                  <li key={d.subscriberId}>
                    {d.reference} — {d.displayName} (matched: {d.matchedOn.join(', ')})
                  </li>
                ))}
              </ul>
              {canOverrideDupe ? (
                <Input
                  label="Override Reason (audited)"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Confirmed separate household"
                />
              ) : (
                <div style={{ fontSize: 12, color: 'var(--isp-danger)' }}>
                  You do not have duplicate override permission.
                </div>
              )}
            </div>
          ) : null}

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

export default function SubscribersPage() {
  return (
    <AppShell>
      {(me) => (
        <React.Suspense fallback={<div style={{ padding: 16 }}>Loading subscribers…</div>}>
          <SubscribersContent
            canCreate={me.permissions.includes('subscriber.subscriber.create')}
            canOverrideDupe={me.permissions.includes('subscriber.subscriber.duplicate_override')}
          />
        </React.Suspense>
      )}
    </AppShell>
  );
}
