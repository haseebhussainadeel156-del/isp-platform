'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface AddressObj {
  line1?: string;
  line2?: string;
  city?: string;
  region?: string;
  landmark?: string;
  postalCode?: string;
  country?: string;
}

interface ProfileData {
  header: {
    id: string;
    reference: string;
    displayName: string;
    type: string;
    status: string;
    allowedCommands: string[];
    phone: string;
    email: string | null;
    ownerMembershipId: string | null;
    partnerRef: string | null;
    partner: { id: string; name: string; code: string; tier: string } | null;
    branch: { name: string; code: string } | null;
    area: { name: string; code: string } | null;
    serviceSummary: { total: number; active: number; suspended: number; pending: number };
    dueSummaryPlaceholder: { message: string; openDueMinor?: string };
    freshnessAt: string;
  };
  overview: {
    legalName?: string | null;
    companyName?: string | null;
    secondaryPhone?: string | null;
    identityType?: string | null;
    identityNumber?: string | null;
    identityVerified?: boolean;
    preferredLanguage?: string | null;
    timezone?: string | null;
    billingAddress?: AddressObj | null;
    installAddress?: AddressObj | null;
    billingType?: string;
    taxExempt?: boolean;
    creditTermsDays?: number;
    depositMinor?: string;
    tags?: string[];
    customFields?: Record<string, unknown>;
    acquisitionSource?: string | null;
    createdAt?: string;
    updatedAt?: string;
  };
  services: Array<{
    id: string;
    packageId: string;
    username: string;
    connectionType: string;
    status: string;
    allowedCommands: string[];
    provisionStatus: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    agreedMonthlyMinor: string;
    currency: string;
    autoRenew: boolean;
    renewals: Array<{
      id: string;
      periodKey: string;
      periodStart: string;
      periodEnd: string;
      days: number;
      amountMinor: string;
      currency: string;
      createdAt: string;
    }>;
  }>;
  billing: {
    empty?: boolean;
    message: string;
    openDueMinor?: string;
    invoices?: Array<{ id: string; invoiceNumber: string; status: string; totalAmountMinor: string; currency: string; dueDate: string }>;
    payments?: Array<{ id: string; receiptNumber: string; method: string; amountMinor: string; currency: string; paymentDate: string }>;
  };
  usage: { message: string };
  tickets: { message: string };
  documents: Array<{ id: string; docType: string; label: string; verified: boolean; createdAt: string }>;
  notes: Array<{ id: string; body: string; createdAt: string }>;
  activity: Array<{ id: string; action: string; resourceType: string; outcome: string; createdAt: string }>;
}

function formatAddr(a?: AddressObj | null): string {
  if (!a) return '—';
  const parts = [a.line1, a.line2, a.landmark, a.city, a.region, a.postalCode, a.country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : '—';
}

function ProfileContent({ id, perms }: { id: string; perms: Set<string> }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState('overview');
  const [noteBody, setNoteBody] = React.useState('');

  // Edit subscriber modal
  const [editOpen, setEditOpen] = React.useState(false);
  const [editName, setEditName] = React.useState('');
  const [editLegalName, setEditLegalName] = React.useState('');
  const [editCompanyName, setEditCompanyName] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editSecondaryPhone, setEditSecondaryPhone] = React.useState('');
  const [editEmail, setEditEmail] = React.useState('');
  const [editIdType, setEditIdType] = React.useState('');
  const [editIdNum, setEditIdNum] = React.useState('');
  const [editPartnerRef, setEditPartnerRef] = React.useState('');
  const [editBillingType, setEditBillingType] = React.useState('PREPAID');
  const [editCreditTerms, setEditCreditTerms] = React.useState('0');
  const [editTags, setEditTags] = React.useState('');
  const [editTaxExempt, setEditTaxExempt] = React.useState(false);
  const [editLine1, setEditLine1] = React.useState('');
  const [editCity, setEditCity] = React.useState('');

  // Add service modal
  const [addSvcOpen, setAddSvcOpen] = React.useState(false);
  const [svcPkgId, setSvcPkgId] = React.useState('');
  const [svcUsername, setSvcUsername] = React.useState('');
  const [svcCredential, setSvcCredential] = React.useState('');
  const [svcConnType, setSvcConnType] = React.useState('PPPOE');
  const [svcAutoRenew, setSvcAutoRenew] = React.useState(false);
  const [svcAgreedMinor, setSvcAgreedMinor] = React.useState('');
  const [svcReqAct, setSvcReqAct] = React.useState(true);

  // Edit PPPoE / Service modal
  const [editSvcTarget, setEditSvcTarget] = React.useState<ProfileData['services'][number] | null>(null);
  const [editSvcUsername, setEditSvcUsername] = React.useState('');
  const [editSvcCredential, setEditSvcCredential] = React.useState('');
  const [editSvcConnType, setEditSvcConnType] = React.useState('PPPOE');
  const [editSvcAgreedMinor, setEditSvcAgreedMinor] = React.useState('');
  const [editSvcAutoRenew, setEditSvcAutoRenew] = React.useState(false);

  // Activate / Prorate modal
  const [activateTargetId, setActivateTargetId] = React.useState<string | null>(null);
  const [activateDays, setActivateDays] = React.useState('30');
  const [activateInvoiceBehavior, setActivateInvoiceBehavior] = React.useState<
    'NONE_PHASE_2' | 'DRAFT_INVOICE_PHASE_3' | 'PAID_REQUIRED_PHASE_3'
  >('DRAFT_INVOICE_PHASE_3');
  const [prorationPreview, setProrationPreview] = React.useState<{
    periodStart: string;
    periodEnd: string;
    currency: string;
    priceLayer?: string;
    estimatedProratedMinor: string;
    suggestedCustomerMinor?: string;
    estimatedWholesaleMinor?: string;
    floorApplied?: boolean;
  } | null>(null);

  // Renew modal
  const [renewTarget, setRenewTarget] = React.useState<ProfileData['services'][number] | null>(null);
  const [renewDays, setRenewDays] = React.useState('30');
  const [renewStartMode, setRenewStartMode] = React.useState<'extend' | 'custom'>('extend');
  const [renewStartDate, setRenewStartDate] = React.useState('');

  // Trust Activate modal
  const [trustOpen, setTrustOpen] = React.useState(false);
  const [trustPartnerId, setTrustPartnerId] = React.useState('');
  const [trustPkgId, setTrustPkgId] = React.useState('');
  const [trustRetailMinor, setTrustRetailMinor] = React.useState('');

  const { currency: tenantCurrency } = useTenantCurrency();
  const [payOpen, setPayOpen] = React.useState(false);
  const [payMethod, setPayMethod] = React.useState<'CASH' | 'BANK_MANUAL'>('CASH');
  const [payAmount, setPayAmount] = React.useState('');
  const [payStrategy, setPayStrategy] = React.useState<'OLDEST_FIRST' | 'SPREAD' | 'FUND_NEW_ACTIVATION'>('OLDEST_FIRST');
  const [payPayer, setPayPayer] = React.useState('');
  const [payRef, setPayRef] = React.useState('');

  const query = useQuery({
    queryKey: ['subscribers', 'profile', id],
    queryFn: async () => (await api.get<{ data: ProfileData }>(`/subscribers/${id}`)).data,
  });
  const partnersQuery = useQuery({
    queryKey: ['partners', 'for-sub-profile'],
    enabled: editOpen || trustOpen,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string; tier: string }> }>('/partners')).data,
  });
  const packagesQuery = useQuery({
    queryKey: ['packages', 'for-sub-profile'],
    enabled: addSvcOpen || trustOpen,
    queryFn: async () => (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/packages')).data,
  });

  if (query.isLoading) return <LoadingState message="Loading subscriber profile…" />;
  if (query.isError || !query.data) return <ErrorState message="Could not load subscriber profile." onRetry={() => void query.refetch()} />;

  const p = query.data;
  const ov = p.overview;

  async function handleDeleteSubscriber() {
    if (
      !window.confirm(
        `Permanently delete "${p.header.displayName}"? This only works if they have no active services, invoices, or payment history.`,
      )
    ) {
      return;
    }
    try {
      await api.delete(`/subscribers/${id}`);
      await qc.invalidateQueries({ queryKey: ['subscribers'] });
      toast.push(`Deleted "${p.header.displayName}".`, 'success');
      router.push('/subscribers');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not delete customer.', 'error');
    }
  }

  async function runAccountCommand(command: string) {
    let reason = `Account ${command.toLowerCase()} from 360 profile`;
    if (command === 'SUSPEND' || command === 'TERMINATE') {
      if (!window.confirm(`${command === 'TERMINATE' ? 'Permanently terminate' : 'Suspend'} subscriber account "${p.header.displayName}"?`)) {
        return;
      }
      const entered = window.prompt(`Optional reason for ${command.toLowerCase()}:`, reason);
      if (entered !== null && entered.trim()) reason = entered.trim();
    }
    try {
      await api.post(`/subscribers/${id}/transition`, { command, reason });
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(`Account ${command} applied.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Account transition failed', 'error');
    }
  }

  async function runServiceCommand(serviceId: string, command: string) {
    let reason = 'Triggered from 360 profile';
    if (command === 'SUSPEND' || command === 'TERMINATE') {
      if (!window.confirm(`${command === 'TERMINATE' ? 'Permanently terminate' : 'Suspend'} this service?`)) {
        return;
      }
      const entered = window.prompt(`Optional reason for ${command.toLowerCase()}:`, reason);
      if (entered !== null && entered.trim()) reason = entered.trim();
    }
    try {
      await api.post(`/subscribers/${id}/services/${serviceId}/transition`, { command, reason });
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(`Command ${command} applied.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Transition failed', 'error');
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.patch(`/subscribers/${id}`, {
        displayName: editName.trim(),
        legalName: editLegalName.trim() || null,
        companyName: editCompanyName.trim() || null,
        phone: editPhone.trim(),
        secondaryPhone: editSecondaryPhone.trim() || null,
        email: editEmail.trim() || null,
        identityType: editIdType.trim() || null,
        identityNumber: editIdNum.trim() || null,
        partnerRef: editPartnerRef || null,
        billingType: editBillingType,
        creditTermsDays: Number(editCreditTerms) || 0,
        taxExempt: editTaxExempt,
        tags: editTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        installAddress: editLine1.trim() || editCity.trim() ? { line1: editLine1.trim(), city: editCity.trim() } : null,
      });
      setEditOpen(false);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Subscriber updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function handleAddService(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post(`/subscribers/${id}/services`, {
        packageId: svcPkgId,
        username: svcUsername.trim(),
        credentialRef: svcCredential.trim() || null,
        connectionType: svcConnType,
        autoRenew: svcAutoRenew,
        requestActivation: svcReqAct,
        ...(svcAgreedMinor.trim() ? { agreedMonthlyMinor: svcAgreedMinor.trim() } : {}),
      });
      setAddSvcOpen(false);
      setSvcPkgId('');
      setSvcUsername('');
      setSvcCredential('');
      setSvcAgreedMinor('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Service attached to subscriber.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to add service', 'error');
    }
  }

  function openEditService(svc: ProfileData['services'][number]) {
    setEditSvcTarget(svc);
    setEditSvcUsername(svc.username);
    setEditSvcCredential('');
    setEditSvcConnType(svc.connectionType);
    setEditSvcAgreedMinor(svc.agreedMonthlyMinor);
    setEditSvcAutoRenew(svc.autoRenew);
  }

  async function handleSaveServiceEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editSvcTarget) return;
    try {
      const payload: Record<string, unknown> = {
        username: editSvcUsername.trim(),
        connectionType: editSvcConnType,
        autoRenew: editSvcAutoRenew,
      };
      if (editSvcCredential.trim()) {
        payload.credentialRef = editSvcCredential.trim();
      }
      if (editSvcAgreedMinor.trim()) {
        payload.agreedMonthlyMinor = editSvcAgreedMinor.trim();
      }
      await api.patch(`/subscribers/${id}/services/${editSvcTarget.id}`, payload);
      setEditSvcTarget(null);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('PPPoE username & service details updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to update service', 'error');
    }
  }

  async function handleProrationPreview() {
    if (!activateTargetId) return;
    try {
      const res = (
        await api.post<{ data: NonNullable<typeof prorationPreview> }>(
          `/subscribers/${id}/services/${activateTargetId}/activate`,
          { days: Number(activateDays) || 30, previewOnly: true, invoiceBehavior: activateInvoiceBehavior },
        )
      ).data;
      setProrationPreview(res);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Preview failed', 'error');
    }
  }

  async function handleConfirmActivate(e: React.FormEvent) {
    e.preventDefault();
    if (!activateTargetId) return;
    try {
      const res = (
        await api.post<{ data: { heldForPayment?: boolean; invoiceNumber?: string | null } }>(
          `/subscribers/${id}/services/${activateTargetId}/activate`,
          { days: Number(activateDays) || 30, previewOnly: false, invoiceBehavior: activateInvoiceBehavior },
        )
      ).data;
      setActivateTargetId(null);
      setProrationPreview(null);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(
        res.heldForPayment
          ? `Invoice ${res.invoiceNumber ?? ''} issued — provisioning held until paid.`
          : res.invoiceNumber
            ? `Service activation queued (draft invoice ${res.invoiceNumber} created).`
            : 'Service activation queued.',
        'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Activation failed', 'error');
    }
  }

  async function handleConfirmRenew(e: React.FormEvent) {
    e.preventDefault();
    if (!renewTarget) return;
    try {
      const body: Record<string, unknown> = { days: Number(renewDays) || 30 };
      if (renewStartMode === 'custom' && renewStartDate.trim()) {
        body.periodStartIso = new Date(`${renewStartDate}T00:00:00.000Z`).toISOString();
      }
      const res = (
        await api.post<{ data: { idempotentReplay: boolean } }>(
          `/subscribers/${id}/services/${renewTarget.id}/renew`,
          body,
        )
      ).data;
      setRenewTarget(null);
      setRenewStartDate('');
      setRenewStartMode('extend');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(res.idempotentReplay ? 'Renewal already applied (idempotent).' : 'Service renewed.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Renewal failed', 'error');
    }
  }

  async function handleTrustActivate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = (
        await api.post<{ data: { invoiceNumber?: string; warning?: string | null } }>('/trust/activate', {
          partnerId: trustPartnerId,
          subscriberId: id,
          packageId: trustPkgId,
          ...(trustRetailMinor.trim() ? { retailPriceMinor: trustRetailMinor.trim() } : {}),
          idempotencyKey: `trust:${id}:${trustPkgId}:${Date.now()}`,
        })
      ).data;
      setTrustOpen(false);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(
        res.warning
          ? `Trust activated (${res.invoiceNumber ?? ''}). ${res.warning}`
          : `Trust activation recorded (${res.invoiceNumber ?? ''}).`,
        res.warning ? 'info' : 'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Trust activation failed', 'error');
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/payments', {
        subscriberId: id,
        partnerId: p.header.partnerRef ?? null,
        method: payMethod,
        amountMinor: payAmount.trim(),
        currency: tenantCurrency,
        allocationStrategy: payStrategy,
        payerName: payPayer.trim() || null,
        reference: payRef.trim() || null,
        idempotencyKey: `pay:${id}:${Date.now()}`,
      });
      setPayOpen(false);
      setPayAmount('');
      setPayPayer('');
      setPayRef('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Payment recorded and posted to ledger.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Payment failed', 'error');
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteBody.trim()) return;
    try {
      await api.post(`/subscribers/${id}/notes`, { body: noteBody });
      setNoteBody('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Note added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to add note', 'error');
    }
  }

  function openEditModal() {
    setEditName(p.header.displayName);
    setEditLegalName(ov.legalName ?? '');
    setEditCompanyName(ov.companyName ?? '');
    setEditPhone(p.header.phone);
    setEditSecondaryPhone(ov.secondaryPhone ?? '');
    setEditEmail(p.header.email ?? '');
    setEditIdType(ov.identityType ?? '');
    setEditIdNum(ov.identityNumber ?? '');
    setEditPartnerRef(p.header.partnerRef ?? '');
    setEditBillingType(ov.billingType ?? 'PREPAID');
    setEditCreditTerms(String(ov.creditTermsDays ?? 0));
    setEditTags((ov.tags ?? []).join(', '));
    setEditTaxExempt(Boolean(ov.taxExempt));
    setEditLine1(ov.installAddress?.line1 ?? '');
    setEditCity(ov.installAddress?.city ?? '');
    setEditOpen(true);
  }

  return (
    <div>
      <div style={{ marginBottom: 10, fontSize: 13 }}>
        <Link href="/subscribers" style={{ color: 'var(--isp-primary)' }}>
          ← Back to Subscribers
        </Link>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: 22 }}>{p.header.displayName}</h1>
              <Badge tone="info">{p.header.reference}</Badge>
              <Badge tone={p.header.status === 'ACTIVE' ? 'success' : p.header.status === 'SUSPENDED' ? 'warning' : p.header.status === 'TERMINATED' ? 'danger' : 'neutral'}>
                {p.header.status}
              </Badge>
            </div>
            <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginTop: 6 }}>
              {p.header.phone} {p.header.email ? `· ${p.header.email}` : ''} · Partner:{' '}
              {p.header.partner ? (
                <Link href={`/partners/${p.header.partner.id}`} style={{ color: 'var(--isp-primary)', fontWeight: 600 }}>
                  {p.header.partner.name} ({p.header.partner.tier})
                </Link>
              ) : (
                <strong>Direct ISP</strong>
              )}{' '}
              · Services: {p.header.serviceSummary.total} total ({p.header.serviceSummary.active} active, {p.header.serviceSummary.pending} pending)
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
            <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
              {p.header.dueSummaryPlaceholder.message} · Freshness: {new Date(p.header.freshnessAt).toLocaleTimeString()}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {perms.has('subscriber.subscriber.update')
                ? p.header.allowedCommands.map((cmd) => (
                    <Button
                      key={cmd}
                      type="button"
                      size="sm"
                      variant={cmd === 'TERMINATE' ? 'danger' : cmd === 'ACTIVATE' || cmd === 'RECONNECT' ? 'primary' : 'secondary'}
                      onClick={() => void runAccountCommand(cmd)}
                    >
                      {cmd === 'ACTIVATE' ? 'Activate Account' : cmd === 'RECONNECT' ? 'Reconnect Account' : cmd === 'SUSPEND' ? 'Suspend Account' : 'Terminate Account'}
                    </Button>
                  ))
                : null}
              {perms.has('subscriber.subscriber.update') ? (
                <Button type="button" size="sm" variant="secondary" onClick={openEditModal}>
                  Edit / Assign Partner
                </Button>
              ) : null}
              {perms.has('subscriber.subscriber.update') ? (
                <Button type="button" size="sm" variant="danger" onClick={() => void handleDeleteSubscriber()}>
                  Delete
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </Card>

      <div style={{ marginTop: 14 }}>
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'overview', label: 'Overview' },
            { id: 'services', label: `Services (${p.services.length})` },
            { id: 'billing', label: 'Billing & Payments' },
            { id: 'documents', label: `Documents (${p.documents.length})` },
            { id: 'notes', label: `Notes (${p.notes.length})` },
            { id: 'activity', label: 'Activity' },
            { id: 'usage', label: 'Usage' },
            { id: 'tickets', label: 'Tickets' },
          ]}
        />
      </div>

      {tab === 'overview' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
          <Card>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Contact & Identity</h3>
            <div style={{ fontSize: 13, display: 'grid', gap: 6 }}>
              <div><strong>Type:</strong> {p.header.type}</div>
              <div><strong>Legal Name:</strong> {ov.legalName || '—'}</div>
              <div><strong>Company:</strong> {ov.companyName || '—'}</div>
              <div><strong>Primary Phone:</strong> {p.header.phone}</div>
              <div><strong>Secondary Phone:</strong> {ov.secondaryPhone || '—'}</div>
              <div><strong>Email:</strong> {p.header.email || '—'}</div>
              <div><strong>ID:</strong> {ov.identityType || ov.identityNumber ? `${ov.identityType ?? ''} ${ov.identityNumber ?? ''}`.trim() : '—'} {ov.identityVerified ? <Badge tone="success">Verified</Badge> : null}</div>
            </div>
          </Card>

          <Card>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Location & Addresses</h3>
            <div style={{ fontSize: 13, display: 'grid', gap: 6 }}>
              <div><strong>Branch:</strong> {p.header.branch ? `${p.header.branch.name} (${p.header.branch.code})` : '—'}</div>
              <div><strong>Area:</strong> {p.header.area ? `${p.header.area.name} (${p.header.area.code})` : '—'}</div>
              <div><strong>Install Address:</strong> {formatAddr(ov.installAddress)}</div>
              <div><strong>Billing Address:</strong> {formatAddr(ov.billingAddress)}</div>
            </div>
          </Card>

          <Card>
            <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Commercial & Billing Terms</h3>
            <div style={{ fontSize: 13, display: 'grid', gap: 6 }}>
              <div><strong>Billing Type:</strong> <Badge tone="info">{ov.billingType ?? 'PREPAID'}</Badge></div>
              <div><strong>Tax Exempt:</strong> {ov.taxExempt ? <Badge tone="warning">Yes</Badge> : 'No'}</div>
              <div><strong>Credit Terms:</strong> {ov.creditTermsDays ?? 0} day(s)</div>
              <div><strong>Deposit (minor):</strong> {ov.depositMinor ?? '0'}</div>
              <div><strong>Source:</strong> {ov.acquisitionSource || '—'}</div>
              <div>
                <strong>Tags:</strong>{' '}
                {(ov.tags ?? []).length > 0 ? (ov.tags ?? []).map((tg) => <Badge key={tg} tone="neutral">{tg}</Badge>) : '—'}
              </div>
            </div>
          </Card>
        </div>
      ) : null}

      {tab === 'services' ? (
        <div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            {perms.has('subscriber.service.activate') ? (
              <Button type="button" size="sm" onClick={() => setAddSvcOpen(true)}>
                + Add Service
              </Button>
            ) : null}
            {perms.has('subscriber.service.activate') ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setTrustPartnerId(p.header.partnerRef ?? '');
                  setTrustPkgId(p.services[0]?.packageId ?? '');
                  setTrustRetailMinor(p.services[0]?.agreedMonthlyMinor ?? '');
                  setTrustOpen(true);
                }}
              >
                Trust Activate (Partner Wallet)
              </Button>
            ) : null}
          </div>

          {p.services.length === 0 ? (
            <EmptyState message="No services attached yet. Click + Add Service above to assign a package, then activate or renew it." />
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {p.services.map((s) => (
                <Card key={s.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 15 }}>{s.username}</strong>
                        <Badge tone="info">{s.connectionType}</Badge>
                        <Badge tone={s.status === 'ACTIVE' ? 'success' : s.status === 'SUSPENDED' ? 'warning' : s.status === 'TERMINATED' ? 'danger' : 'neutral'}>
                          {s.status}
                        </Badge>
                        {s.autoRenew ? <Badge tone="success">Auto-Renew</Badge> : null}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                        <span>Monthly: <strong>{s.currency} {s.agreedMonthlyMinor}</strong></span>
                        <span>Expires: <strong>{s.currentPeriodEnd ? s.currentPeriodEnd.slice(0, 10) : 'Not active yet'}</strong></span>
                        <span>Provisioning: <strong>{s.provisionStatus}</strong></span>
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 8,
                      marginTop: 12,
                      paddingTop: 12,
                      borderTop: '1px solid var(--isp-border)',
                    }}
                  >
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {perms.has('subscriber.service.renew') && s.allowedCommands.includes('RENEW') ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setRenewTarget(s);
                            setRenewDays('30');
                            setRenewStartMode('extend');
                            setRenewStartDate('');
                          }}
                        >
                          Renew
                        </Button>
                      ) : null}
                      {perms.has('subscriber.service.activate') && s.allowedCommands.includes('MARK_PROVISIONED') ? (
                        <Button type="button" size="sm" onClick={() => void runServiceCommand(s.id, 'MARK_PROVISIONED')}>
                          Mark Provisioned
                        </Button>
                      ) : null}
                      {perms.has('subscriber.service.activate') && s.status !== 'TERMINATED' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setActivateTargetId(s.id);
                            setActivateDays('30');
                            setProrationPreview(null);
                          }}
                        >
                          Activate / Prorate
                        </Button>
                      ) : null}
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {perms.has('subscriber.subscriber.update') && s.status !== 'TERMINATED' ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => openEditService(s)}>
                          Edit PPPoE
                        </Button>
                      ) : null}
                      {perms.has('subscriber.service.suspend') && s.allowedCommands.includes('SUSPEND') ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => void runServiceCommand(s.id, 'SUSPEND')}>
                          Suspend
                        </Button>
                      ) : null}
                      {perms.has('subscriber.service.reconnect') && s.allowedCommands.includes('RECONNECT') ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => void runServiceCommand(s.id, 'RECONNECT')}>
                          Reconnect
                        </Button>
                      ) : null}
                      {perms.has('subscriber.subscriber.terminate') && s.allowedCommands.includes('TERMINATE') ? (
                        <Button type="button" size="sm" variant="danger" onClick={() => void runServiceCommand(s.id, 'TERMINATE')}>
                          Terminate
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {s.status === 'PENDING_PROVISIONING' ? (
                    <div className="isp-info-box" style={{ marginTop: 10, marginBottom: 0 }}>
                      Waiting for provisioning. Click <strong>Mark Provisioned</strong> to mark this service ACTIVE and
                      enable Renew / Suspend / Reconnect.
                    </div>
                  ) : null}

                  {s.renewals.length > 0 ? (
                    <details style={{ marginTop: 10 }}>
                      <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--isp-muted)' }}>
                        Renewal History ({s.renewals.length})
                      </summary>
                      <div style={{ marginTop: 8 }}>
                        <Table
                          rows={s.renewals}
                          columns={[
                            { key: 'period', header: 'Period', render: (r) => r.periodKey },
                            { key: 'dates', header: 'Dates', render: (r) => `${r.periodStart.slice(0, 10)} → ${r.periodEnd.slice(0, 10)}` },
                            { key: 'days', header: 'Days', render: (r) => r.days },
                            { key: 'amt', header: 'Amount (minor)', render: (r) => `${r.currency} ${r.amountMinor}` },
                          ]}
                        />
                      </div>
                    </details>
                  ) : null}
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'billing' ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>Open Due (minor units):</strong> {p.billing.openDueMinor ?? '0'}
              </div>
              {perms.has('billing.payment.create') ? (
                <Button type="button" size="sm" onClick={() => setPayOpen(true)}>
                  Record Payment
                </Button>
              ) : null}
            </div>
          </Card>
          {(!p.billing.invoices?.length && !p.billing.payments?.length) ? (
            <EmptyState message={p.billing.message} />
          ) : (
            <>
              <Table
                rows={p.billing.invoices ?? []}
                emptyText="No invoices yet."
                columns={[
                  { key: 'num', header: 'Invoice', render: (i) => <strong>{i.invoiceNumber}</strong> },
                  { key: 'status', header: 'Status', render: (i) => <Badge tone="info">{i.status}</Badge> },
                  { key: 'total', header: 'Total (minor)', render: (i) => `${i.currency} ${i.totalAmountMinor}` },
                  { key: 'due', header: 'Due', render: (i) => i.dueDate },
                ]}
              />
              <Table
                rows={p.billing.payments ?? []}
                emptyText="No payments yet."
                columns={[
                  { key: 'rcp', header: 'Receipt', render: (pm) => <strong>{pm.receiptNumber}</strong> },
                  { key: 'method', header: 'Method', render: (pm) => pm.method },
                  { key: 'amt', header: 'Amount (minor)', render: (pm) => `${pm.currency} ${pm.amountMinor}` },
                  { key: 'date', header: 'Date', render: (pm) => pm.paymentDate },
                ]}
              />
            </>
          )}
        </div>
      ) : null}

      {tab === 'usage' ? <EmptyState message={p.usage.message} /> : null}
      {tab === 'tickets' ? <EmptyState message={p.tickets.message} /> : null}

      {tab === 'documents' ? (
        <Table
          rows={p.documents}
          emptyText="No documents attached yet."
          columns={[
            { key: 'type', header: 'Type', render: (d) => d.docType },
            { key: 'label', header: 'Label', render: (d) => d.label },
            { key: 'ver', header: 'Status', render: (d) => <Badge tone={d.verified ? 'success' : 'neutral'}>{d.verified ? 'Verified' : 'Pending'}</Badge> },
          ]}
        />
      ) : null}

      {tab === 'notes' ? (
        <Card>
          {perms.has('subscriber.subscriber.update') ? (
            <form onSubmit={(e) => void handleAddNote(e)} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <Input label="Add note" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} />
              <div style={{ alignSelf: 'end', paddingBottom: 12 }}>
                <Button type="submit" size="sm">Add</Button>
              </div>
            </form>
          ) : null}
          {p.notes.length === 0 ? (
            <EmptyState message="No notes yet." />
          ) : (
            p.notes.map((n) => (
              <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--isp-border)' }}>
                <div>{n.body}</div>
                <div style={{ fontSize: 11, color: 'var(--isp-muted)' }}>{new Date(n.createdAt).toLocaleString()}</div>
              </div>
            ))
          )}
        </Card>
      ) : null}

      {tab === 'activity' ? (
        <Table
          rows={p.activity}
          emptyText="No audit activity yet."
          columns={[
            { key: 'action', header: 'Action', render: (a) => <strong>{a.action}</strong> },
            { key: 'res', header: 'Resource', render: (a) => a.resourceType },
            { key: 'out', header: 'Outcome', render: (a) => <Badge tone="info">{a.outcome}</Badge> },
            { key: 'at', header: 'Time', render: (a) => new Date(a.createdAt).toLocaleString() },
          ]}
        />
      ) : null}

      {/* Edit Subscriber Modal */}
      <Modal open={editOpen} title="Edit Subscriber Profile" onClose={() => setEditOpen(false)}>
        <form onSubmit={(e) => void handleSaveEdit(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Input label="Display Name" required value={editName} onChange={(e) => setEditName(e.target.value)} />
            <Input label="Legal Name" value={editLegalName} onChange={(e) => setEditLegalName(e.target.value)} />
            <Input label="Company Name" value={editCompanyName} onChange={(e) => setEditCompanyName(e.target.value)} />
            <Input label="Primary Phone" required value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
            <Input label="Secondary Phone" value={editSecondaryPhone} onChange={(e) => setEditSecondaryPhone(e.target.value)} />
            <Input label="Email" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
            <Input label="ID Type (e.g. CNIC/Passport)" value={editIdType} onChange={(e) => setEditIdType(e.target.value)} />
            <Input label="ID Number" value={editIdNum} onChange={(e) => setEditIdNum(e.target.value)} />
            <Input label="Install Address Line 1" value={editLine1} onChange={(e) => setEditLine1(e.target.value)} />
            <Input label="City" value={editCity} onChange={(e) => setEditCity(e.target.value)} />
            <Select
              label="Billing Type"
              value={editBillingType}
              onChange={(e) => setEditBillingType(e.target.value)}
              options={[
                { value: 'PREPAID', label: 'Prepaid' },
                { value: 'POSTPAID', label: 'Postpaid' },
              ]}
            />
            <Input label="Credit Terms (days)" type="number" min={0} max={365} value={editCreditTerms} onChange={(e) => setEditCreditTerms(e.target.value)} />
          </div>
          <Select
            label="Assigned Partner"
            value={editPartnerRef}
            onChange={(e) => setEditPartnerRef(e.target.value)}
            options={[
              { value: '', label: '(Direct ISP customer)' },
              ...(partnersQuery.data ?? []).map((pt) => ({ value: pt.id, label: `${pt.name} (${pt.tier} · ${pt.code})` })),
            ]}
          />
          <Input label="Tags (comma-separated)" placeholder="vip, fiber" value={editTags} onChange={(e) => setEditTags(e.target.value)} />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
            <input type="checkbox" checked={editTaxExempt} onChange={(e) => setEditTaxExempt(e.target.checked)} />
            Tax exempt
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button type="submit">Save Changes</Button>
          </div>
        </form>
      </Modal>

      {/* Add Service Modal */}
      <Modal open={addSvcOpen} title="Add Service to Subscriber" onClose={() => setAddSvcOpen(false)}>
        <form onSubmit={(e) => void handleAddService(e)}>
          <Select
            label="Package"
            required
            value={svcPkgId}
            onChange={(e) => setSvcPkgId(e.target.value)}
            options={[
              { value: '', label: 'Select package…' },
              ...(packagesQuery.data ?? []).map((pkg) => ({ value: pkg.id, label: `${pkg.name} (${pkg.code})` })),
            ]}
          />
          <Input label="PPPoE / Service Username *" required placeholder="alice.ppp" value={svcUsername} onChange={(e) => setSvcUsername(e.target.value)} />
          <Input label="PPPoE Password / Secret Ref (optional)" type="password" placeholder="Write-only credential" value={svcCredential} onChange={(e) => setSvcCredential(e.target.value)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Select
              label="Connection Type"
              value={svcConnType}
              onChange={(e) => setSvcConnType(e.target.value)}
              options={[
                { value: 'PPPOE', label: 'PPPoE' },
                { value: 'HOTSPOT', label: 'Hotspot' },
                { value: 'STATIC_IP', label: 'Static IP' },
                { value: 'DHCP', label: 'DHCP' },
                { value: 'FTTH', label: 'FTTH' },
              ]}
            />
            <Input label="Agreed Monthly Price (optional, minor)" type="number" value={svcAgreedMinor} onChange={(e) => setSvcAgreedMinor(e.target.value)} />
          </div>
          <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 12 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={svcReqAct} onChange={(e) => setSvcReqAct(e.target.checked)} />
              Queue activation immediately
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={svcAutoRenew} onChange={(e) => setSvcAutoRenew(e.target.checked)} />
              Auto-renew
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setAddSvcOpen(false)}>Cancel</Button>
            <Button type="submit">Add Service</Button>
          </div>
        </form>
      </Modal>

      {/* Activate / Prorate Modal */}
      <Modal open={Boolean(activateTargetId)} title="Activate Service & Proration Preview" onClose={() => setActivateTargetId(null)}>
        <form onSubmit={(e) => void handleConfirmActivate(e)}>
          <p style={{ marginTop: 0, fontSize: 12, color: 'var(--isp-muted)' }}>
            Preview fixed-30 proration (<code>monthly × days ÷ 30</code>) before confirming activation.
          </p>
          <Select
            label="Invoice Behavior (§10.4)"
            value={activateInvoiceBehavior}
            onChange={(e) => setActivateInvoiceBehavior(e.target.value as typeof activateInvoiceBehavior)}
            options={[
              { value: 'DRAFT_INVOICE_PHASE_3', label: 'Create draft invoice & queue provisioning' },
              { value: 'PAID_REQUIRED_PHASE_3', label: 'Issue invoice & hold provisioning until paid' },
              { value: 'NONE_PHASE_2', label: 'No invoice (CRM queue only)' },
            ]}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'end', marginBottom: 10 }}>
            <Input label="Activation Days (1–365)" type="number" min={1} max={365} required value={activateDays} onChange={(e) => setActivateDays(e.target.value)} />
            <Button type="button" size="sm" variant="secondary" onClick={() => void handleProrationPreview()}>
              Preview Cost
            </Button>
          </div>
          {prorationPreview ? (
            <Card>
              <div style={{ fontSize: 13, display: 'grid', gap: 4 }}>
                <div>Period: <strong>{prorationPreview.periodStart.slice(0, 10)}</strong> → <strong>{prorationPreview.periodEnd.slice(0, 10)}</strong></div>
                <div>Price Layer: <Badge tone="info">{prorationPreview.priceLayer ?? 'SERVICE_STANDARD'}</Badge></div>
                <div>Exact Retail (minor): <strong>{prorationPreview.currency} {prorationPreview.estimatedProratedMinor}</strong></div>
                <div>Suggested Customer (minor): <strong>{prorationPreview.currency} {prorationPreview.suggestedCustomerMinor ?? prorationPreview.estimatedProratedMinor}</strong> {prorationPreview.floorApplied ? <Badge tone="warning">Floor applied</Badge> : null}</div>
                <div>Estimated Wholesale Cost (minor): <strong>{prorationPreview.currency} {prorationPreview.estimatedWholesaleMinor ?? '0'}</strong></div>
              </div>
            </Card>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <Button type="button" variant="secondary" onClick={() => setActivateTargetId(null)}>Cancel</Button>
            <Button type="submit">Confirm Activation</Button>
          </div>
        </form>
      </Modal>

      {/* Edit PPPoE / Service Modal */}
      <Modal
        open={Boolean(editSvcTarget)}
        title={`Edit PPPoE / Service — ${editSvcTarget?.username ?? ''}`}
        onClose={() => setEditSvcTarget(null)}
      >
        <form onSubmit={(e) => void handleSaveServiceEdit(e)}>
          <Input
            label="PPPoE / Service Username *"
            required
            minLength={3}
            value={editSvcUsername}
            onChange={(e) => setEditSvcUsername(e.target.value)}
            placeholder="alice.ppp"
          />
          <Input
            label="New PPPoE Password / Secret Ref (optional)"
            type="password"
            value={editSvcCredential}
            onChange={(e) => setEditSvcCredential(e.target.value)}
            placeholder="Leave blank to keep existing"
            helperText="Stored write-only — never shown again after saving."
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Select
              label="Connection Type"
              value={editSvcConnType}
              onChange={(e) => setEditSvcConnType(e.target.value)}
              options={[
                { value: 'PPPOE', label: 'PPPoE' },
                { value: 'HOTSPOT', label: 'Hotspot' },
                { value: 'STATIC_IP', label: 'Static IP' },
                { value: 'DHCP', label: 'DHCP' },
                { value: 'FTTH', label: 'FTTH' },
              ]}
            />
            <Input
              label={`Monthly Price (${editSvcTarget?.currency ?? tenantCurrency} minor)`}
              type="number"
              min={0}
              value={editSvcAgreedMinor}
              onChange={(e) => setEditSvcAgreedMinor(e.target.value)}
            />
          </div>
          <label className="isp-toggle-row">
            <input type="checkbox" checked={editSvcAutoRenew} onChange={(e) => setEditSvcAutoRenew(e.target.checked)} />
            Auto-renew enabled
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setEditSvcTarget(null)}>Cancel</Button>
            <Button type="submit">Save Service</Button>
          </div>
        </form>
      </Modal>

      {/* Renew Modal */}
      <Modal
        open={Boolean(renewTarget)}
        title={`Renew Service — ${renewTarget?.username ?? ''}`}
        onClose={() => setRenewTarget(null)}
      >
        {renewTarget ? (() => {
          const parsedDays = Math.min(365, Math.max(1, Number(renewDays) || 30));
          const startDateObj =
            renewStartMode === 'custom' && renewStartDate.trim()
              ? new Date(`${renewStartDate}T00:00:00.000Z`)
              : renewTarget.currentPeriodEnd
                ? new Date(renewTarget.currentPeriodEnd)
                : new Date();
          const endDateObj = new Date(startDateObj.getTime() + parsedDays * 86_400_000);
          const monthly = Number(renewTarget.agreedMonthlyMinor) || 0;
          const estMinor = Math.round((monthly * parsedDays) / 30);
          const presets = [
            { days: '7', label: '7d' },
            { days: '15', label: '15d' },
            { days: '30', label: '1 Mo (30d)' },
            { days: '90', label: '3 Mo (90d)' },
            { days: '180', label: '6 Mo (180d)' },
            { days: '365', label: '1 Yr (365d)' },
          ];
          return (
            <form onSubmit={(e) => void handleConfirmRenew(e)}>
              <div className="isp-form-section">
                <div className="isp-detail-grid">
                  <div className="isp-detail-item">
                    <span className="isp-detail-label">PPPoE Username</span>
                    <span className="isp-detail-value"><strong>{renewTarget.username}</strong></span>
                  </div>
                  <div className="isp-detail-item">
                    <span className="isp-detail-label">Current Expiry</span>
                    <span className="isp-detail-value">
                      {renewTarget.currentPeriodEnd ? renewTarget.currentPeriodEnd.slice(0, 10) : 'None'}
                    </span>
                  </div>
                  <div className="isp-detail-item">
                    <span className="isp-detail-label">Monthly Rate</span>
                    <span className="isp-detail-value">
                      {renewTarget.currency} {renewTarget.agreedMonthlyMinor}
                    </span>
                  </div>
                </div>
              </div>

              <div className="isp-field">
                <span className="isp-label">Quick Duration</span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {presets.map((pr) => (
                    <Button
                      key={pr.days}
                      type="button"
                      size="sm"
                      variant={renewDays === pr.days ? 'primary' : 'secondary'}
                      onClick={() => setRenewDays(pr.days)}
                    >
                      {pr.label}
                    </Button>
                  ))}
                </div>
              </div>

              <Input
                label="Custom Renewal Days (1–365)"
                type="number"
                min={1}
                max={365}
                required
                value={renewDays}
                onChange={(e) => setRenewDays(e.target.value)}
              />

              <div style={{ display: 'flex', gap: 18, marginBottom: 10 }}>
                <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                  <input
                    type="radio"
                    name="renewStartMode"
                    checked={renewStartMode === 'extend'}
                    onChange={() => setRenewStartMode('extend')}
                  />
                  Extend from current expiry (recommended)
                </label>
                <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                  <input
                    type="radio"
                    name="renewStartMode"
                    checked={renewStartMode === 'custom'}
                    onChange={() => setRenewStartMode('custom')}
                  />
                  Custom start date
                </label>
              </div>

              {renewStartMode === 'custom' ? (
                <Input
                  label="Start Date"
                  type="date"
                  required
                  value={renewStartDate}
                  onChange={(e) => setRenewStartDate(e.target.value)}
                />
              ) : null}

              <div className="isp-info-box">
                <strong>Renewal Preview:</strong> {startDateObj.toISOString().slice(0, 10)} →{' '}
                <strong>{endDateObj.toISOString().slice(0, 10)}</strong> ({parsedDays} day{parsedDays === 1 ? '' : 's'}) ·
                Est. Charge: <strong>{renewTarget.currency} {estMinor}</strong>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button type="button" variant="secondary" onClick={() => setRenewTarget(null)}>Cancel</Button>
                <Button type="submit">Confirm Renewal</Button>
              </div>
            </form>
          );
        })() : null}
      </Modal>

      {/* Trust Activate Modal */}
      <Modal open={trustOpen} title="Trust Activation (Partner Wallet)" onClose={() => setTrustOpen(false)}>
        <form onSubmit={(e) => void handleTrustActivate(e)}>
          <Select
            label="Partner (wallet debited wholesale)"
            required
            value={trustPartnerId}
            onChange={(e) => setTrustPartnerId(e.target.value)}
            options={[
              { value: '', label: 'Select partner…' },
              ...(partnersQuery.data ?? []).map((pt) => ({ value: pt.id, label: `${pt.name} (${pt.tier})` })),
            ]}
          />
          <Select
            label="Package"
            required
            value={trustPkgId}
            onChange={(e) => setTrustPkgId(e.target.value)}
            options={[
              { value: '', label: 'Select package…' },
              ...(packagesQuery.data ?? []).map((pkg) => ({ value: pkg.id, label: `${pkg.name} (${pkg.code})` })),
            ]}
          />
          <Input label="Retail Price (optional, minor units)" type="number" value={trustRetailMinor} onChange={(e) => setTrustRetailMinor(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setTrustOpen(false)}>Cancel</Button>
            <Button type="submit">Trust Activate</Button>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal open={payOpen} title="Record Manual Payment" onClose={() => setPayOpen(false)}>
        <form onSubmit={(e) => void handleRecordPayment(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'center' }}>
            <Select
              label="Method"
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as 'CASH' | 'BANK_MANUAL')}
              options={[
                { value: 'CASH', label: 'Cash (creates handover custody)' },
                { value: 'BANK_MANUAL', label: 'Bank Transfer (manual)' },
              ]}
            />
            <div style={{ fontSize: 13, paddingTop: 12 }}>
              Currency: <Badge tone="info">{tenantCurrency}</Badge>
            </div>
          </div>
          <Input label="Amount (minor units)" type="number" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          <Select
            label="Allocation Strategy"
            value={payStrategy}
            onChange={(e) => setPayStrategy(e.target.value as typeof payStrategy)}
            options={[
              { value: 'OLDEST_FIRST', label: 'Oldest invoices first' },
              { value: 'SPREAD', label: 'Spread evenly across open invoices' },
              { value: 'FUND_NEW_ACTIVATION', label: 'Customer credit (leave old arrears)' },
            ]}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Input label="Payer Name" value={payPayer} onChange={(e) => setPayPayer(e.target.value)} />
            <Input label="Reference / Slip #" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button type="submit">Record Payment</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function SubscriberProfilePage() {
  const params = useParams<{ id: string }>();
  return <AppShell>{(me) => <ProfileContent id={params.id} perms={new Set(me.permissions)} />}</AppShell>;
}
