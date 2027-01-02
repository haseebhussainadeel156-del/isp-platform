'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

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

function suggestUsername(displayName: string, phone: string): string {
  const base = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 20);
  const digits = phone.replace(/\D/g, '').slice(-4);
  if (base && digits) return `${base}.${digits}`;
  return base || (digits ? `user.${digits}` : 'customer.1');
}

function SubscribersContent({
  canCreate,
  canOverrideDupe,
  isPartnerLogin,
}: {
  canCreate: boolean;
  canOverrideDupe: boolean;
  isPartnerLogin: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [search, setSearch] = React.useState(searchParams.get('q') ?? '');
  const [open, setOpen] = React.useState(false);
  const [step, setStep] = React.useState<1 | 2>(1);
  const [showMore, setShowMore] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [checkingDupes, setCheckingDupes] = React.useState(false);

  React.useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (search.trim()) params.set('q', search);
    else params.delete('q');
    const qs = params.toString();
    const target = qs ? `${pathname}?${qs}` : pathname;
    const current = searchParams.toString() ? `${pathname}?${searchParams.toString()}` : pathname;
    if (target !== current) router.replace(target, { scroll: false });
  }, [search, pathname, router, searchParams]);

  // Step 1: Basics
  const [displayName, setDisplayName] = React.useState('');
  const [type, setType] = React.useState<'INDIVIDUAL' | 'BUSINESS'>('INDIVIDUAL');
  const [companyName, setCompanyName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [secondaryPhone, setSecondaryPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [identityNumber, setIdentityNumber] = React.useState('');
  const [branchId, setBranchId] = React.useState('');
  const [areaId, setAreaId] = React.useState('');
  const [partnerRef, setPartnerRef] = React.useState('');
  const [line1, setLine1] = React.useState('');
  const [city, setCity] = React.useState('');
  const [latitude, setLatitude] = React.useState('');
  const [longitude, setLongitude] = React.useState('');
  const [billingType, setBillingType] = React.useState<'PREPAID' | 'POSTPAID'>('PREPAID');
  const [taxExempt, setTaxExempt] = React.useState(false);
  const [creditTermsDays, setCreditTermsDays] = React.useState('0');
  const [acquisitionSource, setAcquisitionSource] = React.useState('');
  const [tagsInput, setTagsInput] = React.useState('');

  // Step 2: Optional Internet Plan
  const [packageId, setPackageId] = React.useState('');
  const [connectionType, setConnectionType] = React.useState('PPPOE');
  const [username, setUsername] = React.useState('');
  const [credentialRef, setCredentialRef] = React.useState('');

  // Duplicate check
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
    enabled: open && isPartnerLogin && Boolean(partnerRef),
    queryFn: async () =>
      (await api.get<{ data: { controls: { allowSetPackage: boolean } } }>(`/partners/${partnerRef}/controls`)).data
        .controls,
  });

  const canAssignInitialPackage =
    !isPartnerLogin || !partnerRef || Boolean(partnerControlsQuery.data?.allowSetPackage);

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

  function resetForm() {
    setStep(1);
    setShowMore(false);
    setDisplayName('');
    setType('INDIVIDUAL');
    setCompanyName('');
    setPhone('');
    setSecondaryPhone('');
    setEmail('');
    setIdentityNumber('');
    setBranchId('');
    setAreaId('');
    setPartnerRef('');
    setLine1('');
    setCity('');
    setLatitude('');
    setLongitude('');
    setBillingType('PREPAID');
    setTaxExempt(false);
    setCreditTermsDays('0');
    setAcquisitionSource('');
    setTagsInput('');
    setPackageId('');
    setConnectionType('PPPOE');
    setUsername('');
    setCredentialRef('');
    setDupes([]);
    setOverrideReason('');
  }

  async function runDuplicateCheck(silent = true) {
    if (!phone.trim() && !email.trim() && !identityNumber.trim() && !username.trim()) return;
    if (phone.trim().length > 0 && phone.trim().length < 5 && !email.trim() && !identityNumber.trim() && !username.trim()) {
      return;
    }
    setCheckingDupes(true);
    try {
      const res = (
        await api.post<{ data: { matches: DuplicateMatch[] } }>('/subscribers/duplicate-check', {
          phone: phone.trim() || '00000',
          email: email.trim() || null,
          identityNumber: identityNumber.trim() || null,
          username: username.trim() || null,
        })
      ).data;
      setDupes(res.matches);
      if (!silent) {
        if (res.matches.length === 0) toast.push('No duplicate customers found.', 'success');
        else toast.push(`Found ${res.matches.length} similar customer(s).`, 'info');
      }
    } catch {
      if (!silent) toast.push('Could not check for duplicates right now.', 'error');
    } finally {
      setCheckingDupes(false);
    }
  }

  function handleAreaChange(nextAreaId: string) {
    setAreaId(nextAreaId);
    if (!branchId && nextAreaId) {
      const picked = (areasQuery.data ?? []).find((a) => a.id === nextAreaId);
      if (picked?.branchId) {
        setBranchId(picked.branchId);
      }
    }
  }

  function goToStep2() {
    if (displayName.trim().length < 2) {
      toast.push('Enter the customer name first.', 'error');
      return;
    }
    if (phone.trim().length < 5) {
      toast.push('Enter a valid phone number first.', 'error');
      return;
    }
    if (!username.trim()) {
      setUsername(suggestUsername(displayName, phone));
    }
    setStep(2);
  }

  async function handleCreate(includeService: boolean) {
    if (displayName.trim().length < 2) {
      toast.push('Enter the customer name.', 'error');
      return;
    }
    if (phone.trim().length < 5) {
      toast.push('Enter a valid phone number.', 'error');
      return;
    }
    if (includeService && packageId && !username.trim()) {
      toast.push('Enter an internet username for the selected plan.', 'error');
      return;
    }
    if (includeService && !packageId && username.trim()) {
      toast.push('Pick an internet plan, or leave the plan blank to add later.', 'error');
      return;
    }

    const parsedLat = latitude.trim() ? Number(latitude.trim()) : null;
    const parsedLng = longitude.trim() ? Number(longitude.trim()) : null;
    if ((parsedLat !== null && Number.isNaN(parsedLat)) || (parsedLng !== null && Number.isNaN(parsedLng))) {
      toast.push('GPS coordinates must be valid numbers.', 'error');
      return;
    }

    const tags = tagsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        displayName: displayName.trim(),
        type,
        companyName: type === 'BUSINESS' ? companyName.trim() || null : null,
        phone: phone.trim(),
        secondaryPhone: secondaryPhone.trim() || null,
        email: email.trim() || null,
        identityNumber: identityNumber.trim() || null,
        billingType,
        taxExempt,
        creditTermsDays: Number(creditTermsDays) || 0,
        acquisitionSource: acquisitionSource.trim() || null,
        tags,
        ...(branchId ? { branchId } : {}),
        areaId: areaId || null,
        partnerRef: partnerRef || null,
        installAddress: line1.trim() || city.trim() ? { line1: line1.trim(), city: city.trim() } : null,
        latitude: parsedLat,
        longitude: parsedLng,
        duplicateOverride: dupes.length > 0 && Boolean(overrideReason.trim()),
        duplicateOverrideReason: overrideReason.trim() || null,
      };
      if (includeService && packageId && username.trim()) {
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
      resetForm();
      await qc.invalidateQueries({ queryKey: ['subscribers'] });
      toast.push(
        includeService && packageId ? 'Customer and internet plan saved.' : 'Customer saved.',
        'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not save customer.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 10, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0 }}>Customers</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Search, view, and add customer accounts.
          </p>
        </div>
        {canCreate ? (
          <Button
            type="button"
            onClick={() => {
              resetForm();
              setOpen(true);
            }}
          >
            + Add Customer
          </Button>
        ) : null}
      </div>

      <Card>
        <Input
          label="Search"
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
              { key: 'services', header: 'Plans', render: (s) => s.serviceCount },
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

      <Modal
        open={open}
        title={step === 1 ? 'Add Customer — Step 1 of 2: Basics' : 'Add Customer — Step 2 of 2: Internet Plan'}
        onClose={() => setOpen(false)}
      >
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <Badge tone={step === 1 ? 'info' : 'success'}>1. Customer basics</Badge>
          <Badge tone={step === 2 ? 'info' : 'neutral'}>2. Internet plan (optional)</Badge>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (step === 1) {
              void handleCreate(false);
            } else {
              void handleCreate(Boolean(packageId));
            }
          }}
        >
          {step === 1 ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Input
                  label="Full Name *"
                  required
                  placeholder="e.g. Ali Raza"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
                <Input
                  label="Phone Number *"
                  required
                  placeholder="e.g. 0300-1234567"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  onBlur={() => void runDuplicateCheck(true)}
                />
                <Select
                  label="Customer Type"
                  value={type}
                  onChange={(e) => setType(e.target.value === 'BUSINESS' ? 'BUSINESS' : 'INDIVIDUAL')}
                  options={[
                    { value: 'INDIVIDUAL', label: 'Home / Individual' },
                    { value: 'BUSINESS', label: 'Business / Office' },
                  ]}
                />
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
                  onChange={(e) => handleAreaChange(e.target.value)}
                  options={[
                    { value: '', label: '(No area selected)' },
                    ...(areasQuery.data ?? []).map((a) => ({
                      value: a.id,
                      label: `${a.name} (${a.code})`,
                    })),
                  ]}
                />
                <Select
                  label="Partner / Reseller (optional)"
                  value={partnerRef}
                  onChange={(e) => {
                    setPartnerRef(e.target.value);
                    setPackageId('');
                  }}
                  options={[
                    { value: '', label: '(Direct ISP customer)' },
                    ...filteredPartners.map((p) => ({
                      value: p.id,
                      label: `${p.name} (${p.code})`,
                    })),
                  ]}
                />
                <Input
                  label="Address (optional)"
                  placeholder="House / street"
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                />
                <Input label="City (optional)" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>

              <div style={{ margin: '8px 0 12px' }}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowMore((prev) => !prev)}
                >
                  {showMore ? '▾ Hide extra details' : '▸ More details (ID, email, billing, GPS, tags)'}
                </Button>
              </div>

              {showMore ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 10,
                    padding: 12,
                    border: '1px solid var(--isp-border)',
                    borderRadius: 8,
                    marginBottom: 12,
                  }}
                >
                  {type === 'BUSINESS' ? (
                    <Input
                      label="Company Name"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                    />
                  ) : null}
                  <Input
                    label="Secondary Phone"
                    value={secondaryPhone}
                    onChange={(e) => setSecondaryPhone(e.target.value)}
                  />
                  <Input
                    label="Email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => void runDuplicateCheck(true)}
                  />
                  <Input
                    label="CNIC / ID Number"
                    value={identityNumber}
                    onChange={(e) => setIdentityNumber(e.target.value)}
                    onBlur={() => void runDuplicateCheck(true)}
                  />
                  <Select
                    label="Payment Style"
                    value={billingType}
                    onChange={(e) => setBillingType(e.target.value === 'POSTPAID' ? 'POSTPAID' : 'PREPAID')}
                    options={[
                      { value: 'PREPAID', label: 'Prepaid (pay before use)' },
                      { value: 'POSTPAID', label: 'Postpaid (bill later)' },
                    ]}
                  />
                  <Input
                    label="Grace Days (for postpaid)"
                    type="number"
                    min="0"
                    max="365"
                    value={creditTermsDays}
                    onChange={(e) => setCreditTermsDays(e.target.value)}
                  />
                  <Input
                    label="How did they find us?"
                    placeholder="e.g. Referral, Walk-in, Facebook"
                    value={acquisitionSource}
                    onChange={(e) => setAcquisitionSource(e.target.value)}
                  />
                  <Input
                    label="Tags (comma-separated)"
                    placeholder="e.g. VIP, Fiber, Home"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                  />
                  <Input
                    label="Map Latitude (for fiber install)"
                    placeholder="e.g. 31.5204"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                  />
                  <Input
                    label="Map Longitude (for fiber install)"
                    placeholder="e.g. 74.3587"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, alignSelf: 'center' }}>
                    <input
                      type="checkbox"
                      checked={taxExempt}
                      onChange={(e) => setTaxExempt(e.target.checked)}
                    />
                    Tax-exempt customer
                  </label>
                </div>
              ) : null}

              {checkingDupes ? (
                <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginBottom: 8 }}>
                  Checking for duplicate accounts…
                </div>
              ) : null}
            </>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {canAssignInitialPackage ? (
                <Select
                  label="Internet Plan (optional)"
                  value={packageId}
                  onChange={(e) => setPackageId(e.target.value)}
                  options={[
                    {
                      value: '',
                      label:
                        partnerRef && availablePackages.length === 0
                          ? '(No plans assigned to this partner)'
                          : '(Add plan later)',
                    },
                    ...availablePackages.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
                  ]}
                />
              ) : (
                <div style={{ fontSize: 12, color: 'var(--isp-muted)', alignSelf: 'center', padding: '6px 0' }}>
                  Choosing a plan is turned off for this partner.
                </div>
              )}
              <Select
                label="Connection Type"
                value={connectionType}
                onChange={(e) => setConnectionType(e.target.value)}
                options={[
                  { value: 'PPPOE', label: 'PPPoE' },
                  { value: 'FTTH', label: 'Fiber (FTTH)' },
                  { value: 'HOTSPOT', label: 'Hotspot' },
                  { value: 'STATIC_IP', label: 'Static IP' },
                  { value: 'DHCP', label: 'DHCP' },
                ]}
              />
              <div>
                <Input
                  label="Internet Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  onBlur={() => void runDuplicateCheck(true)}
                  placeholder="ali.raza.4567"
                  helperText="Used to sign in on the router"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setUsername(suggestUsername(displayName, phone))}
                >
                  Suggest username
                </Button>
              </div>
              <Input
                label="Internet Password (optional)"
                type="password"
                value={credentialRef}
                onChange={(e) => setCredentialRef(e.target.value)}
                placeholder="Leave blank to set later"
                helperText="Stored safely; never shown again"
              />
              <div
                style={{
                  gridColumn: '1 / -1',
                  fontSize: 12.5,
                  color: 'var(--isp-muted)',
                  background: 'var(--isp-surface-subtle, rgba(0,0,0,0.03))',
                  padding: '8px 10px',
                  borderRadius: 6,
                }}
              >
                You can leave the internet plan blank and add it later from the customer profile. When a plan is chosen, it is saved ready for activation.
              </div>
            </div>
          )}

          {dupes.length > 0 ? (
            <div style={{ padding: 10, border: '1px solid var(--isp-warning)', borderRadius: 6, margin: '10px 0' }}>
              <strong style={{ fontSize: 13 }}>Similar customer already exists:</strong>
              <ul style={{ margin: '6px 0', paddingLeft: 18, fontSize: 12 }}>
                {dupes.map((d) => (
                  <li key={d.subscriberId}>
                    {d.reference} — {d.displayName} (matched: {d.matchedOn.join(', ')})
                  </li>
                ))}
              </ul>
              {canOverrideDupe ? (
                <Input
                  label="Reason to add anyway"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="e.g. Different flat / family member"
                />
              ) : (
                <div style={{ fontSize: 12, color: 'var(--isp-danger)' }}>
                  Ask a manager if you need to create a duplicate customer.
                </div>
              )}
            </div>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
            <div>
              {step === 2 ? (
                <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                  ← Back
                </Button>
              ) : (
                <Button type="button" size="sm" variant="ghost" onClick={() => void runDuplicateCheck(false)}>
                  Check duplicates
                </Button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              {step === 1 ? (
                <>
                  <Button type="submit" variant="secondary" loading={saving}>
                    Save customer now
                  </Button>
                  <Button type="button" onClick={goToStep2}>
                    Next: Internet plan →
                  </Button>
                </>
              ) : (
                <Button type="submit" loading={saving}>
                  {packageId ? 'Save customer & plan' : 'Save customer'}
                </Button>
              )}
            </div>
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
        <React.Suspense fallback={<div style={{ padding: 16 }}>Loading customers…</div>}>
          <SubscribersContent
            canCreate={me.permissions.includes('subscriber.subscriber.create')}
            canOverrideDupe={me.permissions.includes('subscriber.subscriber.duplicate_override')}
            isPartnerLogin={Boolean(me.context.partnerId)}
          />
        </React.Suspense>
      )}
    </AppShell>
  );
}
