'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor, parseMoneyToMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

function subStatusLabel(s: string) {
  if (s === 'PROSPECT') return 'New';
  if (s === 'ACTIVE') return 'Active';
  if (s === 'SUSPENDED') return 'Paused';
  if (s === 'TERMINATED') return 'Closed';
  return s;
}

function svcStatusLabel(s: string) {
  if (s === 'DRAFT') return 'Draft';
  if (s === 'PENDING_PROVISIONING') return 'Waiting';
  if (s === 'ACTIVE') return 'Active';
  if (s === 'SUSPENDED') return 'Paused';
  if (s === 'TERMINATED') return 'Closed';
  return s;
}

function provisionLabel(s: string) {
  if (s === 'NOT_REQUESTED') return 'Not started';
  if (s === 'QUEUED') return 'Waiting to start';
  if (s === 'SUCCEEDED' || s === 'PROVISIONED') return 'Connected';
  if (s === 'FAILED') return 'Needs attention';
  return s.replace(/_/g, ' ');
}

function subTypeLabel(t: string) {
  if (t === 'INDIVIDUAL') return 'Home / Individual';
  if (t === 'BUSINESS') return 'Business';
  return t;
}

function invStatusLabel(s: string) {
  if (s === 'DRAFT') return 'Draft';
  if (s === 'ISSUED') return 'Unpaid';
  if (s === 'PARTIALLY_PAID') return 'Partly Paid';
  if (s === 'PAID') return 'Paid';
  if (s === 'VOID') return 'Cancelled';
  return s;
}

function payMethodLabel(m: string) {
  if (m === 'CASH') return 'Cash';
  if (m === 'BANK_MANUAL') return 'Bank Transfer';
  return m;
}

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
    invoices?: Array<{ id: string; invoiceNumber: string; arising?: string; status: string; totalAmountMinor: string; currency: string; dueDate: string }>;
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

function ProfileContent({
  id,
  perms,
  currentUserId,
  isPartnerLogin,
}: {
  id: string;
  perms: Set<string>;
  currentUserId: string;
  isPartnerLogin: boolean;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const canAssignCollector = perms.has('identity.user.read');
  const [noteBody, setNoteBody] = React.useState('');
  const [openSecs, setOpenSecs] = React.useState({
    plans: true,
    billing: true,
    notes: true,
    details: false,
    activity: false,
  });
  const toggleSec = (k: keyof typeof openSecs) =>
    setOpenSecs((prev) => ({ ...prev, [k]: !prev[k] }));
  const setAllSecs = (open: boolean) =>
    setOpenSecs({ plans: open, billing: open, notes: open, details: open, activity: open });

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

  // Activate modal
  const [activateTargetId, setActivateTargetId] = React.useState<string | null>(null);
  const [activateExpiryMode, setActivateExpiryMode] = React.useState<'default' | 'custom'>('default');
  const [activateDays, setActivateDays] = React.useState('30');
  const [activateCustomExpiry, setActivateCustomExpiry] = React.useState('');
  const [activatePayStatus, setActivatePayStatus] = React.useState<'PAID' | 'TRUST'>('PAID');
  const [actPayMethod, setActPayMethod] = React.useState<'CASH' | 'BANK_MANUAL'>('CASH');
  const [actPayAmount, setActPayAmount] = React.useState('');
  const [actPayReceivedBy, setActPayReceivedBy] = React.useState(currentUserId);
  const [actPayRef, setActPayRef] = React.useState('');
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
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [activateBusy, setActivateBusy] = React.useState(false);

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
  const [payCollectorId, setPayCollectorId] = React.useState(currentUserId);
  const [payRef, setPayRef] = React.useState('');

  const staffQuery = useQuery({
    queryKey: ['staff', 'for-collector'],
    enabled: canAssignCollector && (Boolean(activateTargetId) || payOpen),
    queryFn: async () =>
      (await api.get<{ data: Array<{ userId: string; name: string; status: string }> }>('/staff')).data,
  });

  const query = useQuery({
    queryKey: ['subscribers', 'profile', id],
    queryFn: async () => (await api.get<{ data: ProfileData }>(`/subscribers/${id}`)).data,
  });
  const ownerPartnerRef = query.data?.header.partnerRef ?? null;
  const partnerControlsQuery = useQuery({
    queryKey: ['partners', 'controls', ownerPartnerRef],
    enabled: isPartnerLogin && Boolean(ownerPartnerRef),
    queryFn: async () =>
      (
        await api.get<{
          data: {
            controls: {
              allowCreateCustomer: boolean;
              allowEditCustomer?: boolean;
              allowDeleteCustomer: boolean;
              allowSetPackage: boolean;
              allowCustomExpiry: boolean;
              allowConnectionStatus: boolean;
            };
          };
        }>(`/partners/${ownerPartnerRef}/controls`)
      ).data.controls,
  });
  const partnerControls = isPartnerLogin && ownerPartnerRef ? partnerControlsQuery.data ?? null : null;
  const allowEditCustomer = !isPartnerLogin || !ownerPartnerRef || Boolean(partnerControls?.allowEditCustomer);
  const allowDeleteCustomer = !isPartnerLogin || !ownerPartnerRef || Boolean(partnerControls?.allowDeleteCustomer);
  const allowSetPackage = !isPartnerLogin || !ownerPartnerRef || Boolean(partnerControls?.allowSetPackage);
  const allowCustomExpiry = !isPartnerLogin || !ownerPartnerRef || Boolean(partnerControls?.allowCustomExpiry);
  const allowConnectionStatus = !isPartnerLogin || !ownerPartnerRef || Boolean(partnerControls?.allowConnectionStatus);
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
  const partnerAssignmentsQuery = useQuery({
    queryKey: ['partners', 'assignments', ownerPartnerRef],
    enabled: Boolean(ownerPartnerRef) && (addSvcOpen || trustOpen),
    queryFn: async () =>
      (
        await api.get<{ data: { assignments: Array<{ packageId: string; effectiveTo: string | null }> } }>(
          `/partners/${ownerPartnerRef}/assignments`,
        )
      ).data,
  });
  const availablePackagesForSub = React.useMemo(() => {
    const allPkgs = packagesQuery.data ?? [];
    if (!ownerPartnerRef) return allPkgs;
    const now = new Date();
    const allowedIds = new Set(
      (partnerAssignmentsQuery.data?.assignments ?? [])
        .filter((a) => !a.effectiveTo || new Date(a.effectiveTo) > now)
        .map((a) => a.packageId),
    );
    return allPkgs.filter((pkg) => allowedIds.has(pkg.id));
  }, [packagesQuery.data, ownerPartnerRef, partnerAssignmentsQuery.data]);

  React.useEffect(() => {
    if (!activateTargetId) {
      setProrationPreview(null);
      return;
    }
    const payload: Record<string, unknown> = {
      previewOnly: true,
      invoiceBehavior: 'DRAFT_INVOICE_PHASE_3',
    };
    if (activateExpiryMode === 'custom') {
      if (!activateCustomExpiry) {
        setProrationPreview(null);
        return;
      }
      const endDate = new Date(activateCustomExpiry);
      if (Number.isNaN(endDate.getTime()) || endDate <= new Date()) {
        setProrationPreview(null);
        return;
      }
      payload.endAtIso = endDate.toISOString();
    } else {
      payload.days = Math.min(365, Math.max(1, Number(activateDays) || 30));
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = setTimeout(() => {
      void api
        .post<{ data: NonNullable<typeof prorationPreview> }>(
          `/subscribers/${id}/services/${activateTargetId}/activate`,
          payload,
        )
        .then((res) => {
          if (!cancelled) {
            setProrationPreview(res.data);
            const suggested = res.data.suggestedCustomerMinor ?? res.data.estimatedProratedMinor;
            if (suggested && suggested !== '0') {
              setActPayAmount(formatMinor(suggested).replace(/,/g, ''));
            }
          }
        })
        .catch(() => {
          if (!cancelled) setProrationPreview(null);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, activateTargetId, activateExpiryMode, activateDays, activateCustomExpiry]);

  if (query.isLoading) return <LoadingState message="Loading customer profile…" />;
  if (query.isError || !query.data) return <ErrorState message="Could not load customer profile." onRetry={() => void query.refetch()} />;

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
    let agreedMinor: string | undefined;
    if (svcAgreedMinor.trim()) {
      const parsed = parseMoneyToMinor(svcAgreedMinor);
      if (!parsed) {
        toast.push('Please enter a valid monthly price (for example 15 or 19.99).', 'error');
        return;
      }
      agreedMinor = parsed;
    }
    try {
      const created = await api.post<{ data: { id: string } }>(`/subscribers/${id}/services`, {
        packageId: svcPkgId,
        username: svcUsername.trim(),
        credentialRef: svcCredential.trim() || null,
        connectionType: svcConnType,
        autoRenew: svcAutoRenew,
        requestActivation: false,
        ...(agreedMinor ? { agreedMonthlyMinor: agreedMinor } : {}),
      });
      if (svcReqAct) {
        await api.post(`/subscribers/${id}/services/${created.data.id}/activate`, {
          days: 30,
          previewOnly: false,
          invoiceBehavior: 'DRAFT_INVOICE_PHASE_3',
        });
      }
      setAddSvcOpen(false);
      setSvcPkgId('');
      setSvcUsername('');
      setSvcCredential('');
      setSvcAgreedMinor('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(
        svcReqAct ? 'Service added and activated.' : 'Service saved as draft.',
        'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not add service.', 'error');
    }
  }

  function openEditService(svc: ProfileData['services'][number]) {
    setEditSvcTarget(svc);
    setEditSvcUsername(svc.username);
    setEditSvcCredential('');
    setEditSvcConnType(svc.connectionType);
    setEditSvcAgreedMinor(
      svc.agreedMonthlyMinor && svc.agreedMonthlyMinor !== '0'
        ? formatMinor(svc.agreedMonthlyMinor).replace(/,/g, '')
        : '',
    );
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
        const parsed = parseMoneyToMinor(editSvcAgreedMinor);
        if (!parsed) {
          toast.push('Please enter a valid monthly price (for example 15 or 19.99).', 'error');
          return;
        }
        payload.agreedMonthlyMinor = parsed;
      }
      await api.patch(`/subscribers/${id}/services/${editSvcTarget.id}`, payload);
      setEditSvcTarget(null);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Service details updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update service.', 'error');
    }
  }

  async function handleConfirmActivate(e: React.FormEvent) {
    e.preventDefault();
    if (!activateTargetId) return;

    const payload: Record<string, unknown> = {
      previewOnly: false,
      invoiceBehavior: 'DRAFT_INVOICE_PHASE_3',
      isTrust: activatePayStatus === 'TRUST',
      issueInvoice: activatePayStatus === 'PAID',
    };

    if (activateExpiryMode === 'custom') {
      if (!activateCustomExpiry) {
        toast.push('Please choose a custom expiry date and time.', 'error');
        return;
      }
      const endDate = new Date(activateCustomExpiry);
      if (Number.isNaN(endDate.getTime()) || endDate <= new Date()) {
        toast.push('Custom expiry date and time must be in the future.', 'error');
        return;
      }
      payload.endAtIso = endDate.toISOString();
    } else {
      payload.days = Math.min(365, Math.max(1, Number(activateDays) || 30));
    }

    let payMinor: string | null = null;
    if (activatePayStatus === 'PAID') {
      payMinor = parseMoneyToMinor(actPayAmount);
      if (!payMinor) {
        toast.push('Please enter the amount received (for example 15.00).', 'error');
        return;
      }
    }

    setActivateBusy(true);
    try {
      const res = (
        await api.post<{ data: { invoiceId?: string | null; invoiceNumber?: string | null } }>(
          `/subscribers/${id}/services/${activateTargetId}/activate`,
          payload,
        )
      ).data;

      if (activatePayStatus === 'PAID' && payMinor && res.invoiceId) {
        await api.post('/payments', {
          subscriberId: id,
          partnerId: p.header.partnerRef ?? null,
          method: actPayMethod,
          amountMinor: payMinor,
          currency: prorationPreview?.currency ?? tenantCurrency,
          allocationStrategy: 'SPECIFIC',
          allocations: [{ invoiceId: res.invoiceId, amountMinor: payMinor }],
          payerName: p.header.displayName,
          ...(canAssignCollector && actPayReceivedBy ? { collectorUserId: actPayReceivedBy } : {}),
          reference: actPayRef.trim() || null,
          idempotencyKey: `actpay:${res.invoiceId}:${Date.now()}`,
        });
      }

      setActivateTargetId(null);
      setProrationPreview(null);
      setActPayRef('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(
        activatePayStatus === 'TRUST'
          ? `Activated on Trust (${res.invoiceNumber ?? ''}).`
          : `Activated and payment recorded (${res.invoiceNumber ?? ''}).`,
        'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not activate service.', 'error');
    } finally {
      setActivateBusy(false);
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
    let retailMinor: string | undefined;
    if (trustRetailMinor.trim()) {
      const parsed = parseMoneyToMinor(trustRetailMinor);
      if (!parsed) {
        toast.push('Please enter a valid price (for example 15 or 19.99).', 'error');
        return;
      }
      retailMinor = parsed;
    }
    try {
      const res = (
        await api.post<{ data: { invoiceNumber?: string; warning?: string | null } }>('/trust/activate', {
          partnerId: trustPartnerId,
          subscriberId: id,
          packageId: trustPkgId,
          ...(retailMinor ? { retailPriceMinor: retailMinor } : {}),
          idempotencyKey: `trust:${id}:${trustPkgId}:${Date.now()}`,
        })
      ).data;
      setTrustOpen(false);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(
        res.warning
          ? `Activated (${res.invoiceNumber ?? ''}). ${res.warning}`
          : `Activated successfully (${res.invoiceNumber ?? ''}).`,
        res.warning ? 'info' : 'success',
      );
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Activation failed.', 'error');
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    const minor = parseMoneyToMinor(payAmount);
    if (!minor) {
      toast.push('Please enter a valid payment amount (for example 100 or 50.25).', 'error');
      return;
    }
    try {
      await api.post('/payments', {
        subscriberId: id,
        partnerId: p.header.partnerRef ?? null,
        method: payMethod,
        amountMinor: minor,
        currency: tenantCurrency,
        allocationStrategy: payStrategy,
        payerName: payPayer.trim() || null,
        ...(canAssignCollector && payCollectorId ? { collectorUserId: payCollectorId } : {}),
        reference: payRef.trim() || null,
        idempotencyKey: `pay:${id}:${Date.now()}`,
      });
      setPayOpen(false);
      setPayAmount('');
      setPayPayer('');
      setPayRef('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Payment saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not save payment.', 'error');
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

  const dueMinor = bigIntOrZero(p.billing.openDueMinor);
  const nextExpiry = p.services
    .filter((s) => s.currentPeriodEnd && s.status !== 'TERMINATED')
    .map((s) => s.currentPeriodEnd!)
    .sort()[0];

  return (
    <div>
      <div style={{ marginBottom: 12, fontSize: 13 }}>
        <Link href="/subscribers" style={{ color: 'var(--isp-primary)', fontWeight: 600 }}>
          ← Back to Customers
        </Link>
      </div>

      <div className="isp-profile-layout">
        {/* Sticky Left Summary Rail */}
        <aside className="isp-profile-rail">
          <div className="isp-profile-identity">
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <h1 style={{ margin: 0, fontSize: 20, wordBreak: 'break-word' }}>{p.header.displayName}</h1>
                <div style={{ fontSize: 12.5, color: 'var(--isp-muted)', marginTop: 2 }}>{p.header.reference}</div>
              </div>
              <Badge tone={p.header.status === 'ACTIVE' ? 'success' : p.header.status === 'SUSPENDED' ? 'warning' : p.header.status === 'TERMINATED' ? 'danger' : 'info'}>
                {subStatusLabel(p.header.status)}
              </Badge>
            </div>

            <div className="isp-profile-meta">
              <div>{p.header.phone}</div>
              {p.header.email ? <div>{p.header.email}</div> : null}
              {p.header.branch || p.header.area ? (
                <div>{[p.header.branch?.name, p.header.area?.name].filter(Boolean).join(' · ')}</div>
              ) : null}
              <div>
                Partner:{' '}
                {p.header.partner ? (
                  <Link href={`/partners/${p.header.partner.id}`} style={{ fontWeight: 600 }}>
                    {p.header.partner.name}
                  </Link>
                ) : (
                  <strong style={{ color: 'var(--isp-text)' }}>Direct company</strong>
                )}
              </div>
            </div>

            <div className="isp-profile-stats">
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Amount due</span>
                <span className="isp-profile-stat-value" style={{ color: dueMinor > 0n ? 'var(--isp-danger)' : 'var(--isp-success)' }}>
                  {formatMinor(dueMinor, tenantCurrency)}
                </span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Active plans</span>
                <span className="isp-profile-stat-value">
                  {p.header.serviceSummary.active} / {p.header.serviceSummary.total}
                </span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Next expiry</span>
                <span className="isp-profile-stat-value" style={{ fontSize: 13.5 }}>
                  {nextExpiry ? new Date(nextExpiry).toLocaleDateString() : '—'}
                </span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Billing</span>
                <span className="isp-profile-stat-value" style={{ fontSize: 13.5 }}>
                  {ov.billingType === 'POSTPAID' ? 'Pay later' : 'Prepaid'}
                </span>
              </div>
            </div>

            <div className="isp-profile-actions">
              {perms.has('billing.payment.create') ? (
                <Button type="button" size="sm" onClick={() => setPayOpen(true)}>
                  Record Payment
                </Button>
              ) : null}
              {perms.has('subscriber.service.activate') ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (p.header.partnerRef) setTrustPartnerId(p.header.partnerRef);
                    setTrustPkgId('');
                    setTrustRetailMinor('');
                    setTrustOpen(true);
                  }}
                >
                  Activate from Wallet
                </Button>
              ) : null}
              {perms.has('subscriber.subscriber.update')
                ? p.header.allowedCommands.map((cmd) => (
                    <Button
                      key={cmd}
                      type="button"
                      size="sm"
                      variant={cmd === 'TERMINATE' ? 'danger' : cmd === 'ACTIVATE' || cmd === 'RECONNECT' ? 'primary' : 'secondary'}
                      onClick={() => void runAccountCommand(cmd)}
                    >
                      {cmd === 'ACTIVATE'
                        ? 'Activate account'
                        : cmd === 'RECONNECT'
                          ? p.header.status === 'TERMINATED'
                            ? 'Reopen account'
                            : 'Reconnect'
                          : cmd === 'SUSPEND'
                            ? 'Pause account'
                            : 'Close account'}
                    </Button>
                  ))
                : null}
              <div className="isp-profile-actions-row">
                {perms.has('subscriber.subscriber.update') && allowEditCustomer ? (
                  <Button type="button" size="sm" variant="secondary" onClick={openEditModal}>
                    Edit
                  </Button>
                ) : null}
                {perms.has('subscriber.subscriber.update') && allowDeleteCustomer ? (
                  <Button type="button" size="sm" variant="danger" onClick={() => void handleDeleteSubscriber()}>
                    Delete
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          <nav className="isp-profile-jump" aria-label="Jump to section">
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 6px 6px', borderBottom: '1px solid var(--isp-border)', marginBottom: 4 }}>
              <button
                type="button"
                className="isp-col-reset"
                onClick={() => setAllSecs(true)}
              >
                Expand all
              </button>
              <button
                type="button"
                className="isp-col-reset"
                onClick={() => setAllSecs(false)}
              >
                Collapse all
              </button>
            </div>
            <a href="#sec-plans" onClick={() => setOpenSecs((s) => ({ ...s, plans: true }))}>
              <span>Internet plans</span>
              <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{p.services.length}</span>
            </a>
            <a href="#sec-billing" onClick={() => setOpenSecs((s) => ({ ...s, billing: true }))}>
              <span>Bills &amp; payments</span>
              <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{(p.billing.invoices?.length ?? 0) + (p.billing.payments?.length ?? 0)}</span>
            </a>
            <a href="#sec-notes" onClick={() => setOpenSecs((s) => ({ ...s, notes: true }))}>
              <span>Notes &amp; documents</span>
              <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{p.notes.length + p.documents.length}</span>
            </a>
            <a href="#sec-details" onClick={() => setOpenSecs((s) => ({ ...s, details: true }))}>
              <span>Customer details</span>
            </a>
            <a href="#sec-activity" onClick={() => setOpenSecs((s) => ({ ...s, activity: true }))}>
              <span>Activity log</span>
              <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{p.activity.length}</span>
            </a>
          </nav>
        </aside>

        {/* Main Scrollable Stream */}
        <div className="isp-profile-stream">
          {/* 1. Internet Plans (Services) */}
          <section id="sec-plans" className="isp-profile-section">
            <div className="isp-profile-section-head">
              <button
                type="button"
                onClick={() => toggleSec('plans')}
                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}
              >
                <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.plans ? '▾' : '▸'}</span>
                <h2 className="isp-profile-section-title">Internet plans ({p.services.length})</h2>
              </button>
              {perms.has('subscriber.service.activate') ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (p.header.partnerRef) setTrustPartnerId(p.header.partnerRef);
                      setTrustPkgId('');
                      setTrustRetailMinor('');
                      setTrustOpen(true);
                    }}
                  >
                    Activate from Wallet
                  </Button>
                  {isPartnerLogin && ownerPartnerRef && partnerControlsQuery.isLoading ? (
                    <Button type="button" size="sm" disabled>
                      Loading…
                    </Button>
                  ) : allowSetPackage ? (
                    <Button type="button" size="sm" onClick={() => setAddSvcOpen(true)}>
                      + Assign package
                    </Button>
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
                      Assigning packages is turned off for this partner.
                    </span>
                  )}
                </div>
              ) : null}
            </div>

            {openSecs.plans ? (p.services.length === 0 ? (
              <EmptyState message="No internet plan assigned yet. Click + Assign package to add one and activate it." />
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
                          {svcStatusLabel(s.status)}
                        </Badge>
                        {s.autoRenew ? <Badge tone="success">Auto-Renew</Badge> : null}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                        <span>Monthly: <strong>{formatMinor(s.agreedMonthlyMinor, s.currency)}</strong></span>
                        <span>Expires: <strong>{s.currentPeriodEnd ? new Date(s.currentPeriodEnd).toLocaleDateString() : 'Not started yet'}</strong></span>
                        {allowConnectionStatus ? (
                          <span>Connection: <strong>{provisionLabel(s.provisionStatus)}</strong></span>
                        ) : null}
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
                          Mark Connected
                        </Button>
                      ) : null}
                      {perms.has('subscriber.service.activate') && s.status !== 'TERMINATED' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant={s.status === 'ACTIVE' ? 'secondary' : 'primary'}
                          onClick={() => {
                            setActivateTargetId(s.id);
                            setActivateDays('30');
                            setProrationPreview(null);
                          }}
                        >
                          Activate / Change days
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
                      This connection is waiting to be turned on. Once ready, click <strong>Mark Connected</strong> to make it Active.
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
                            { key: 'amt', header: 'Amount', render: (r) => formatMinor(r.amountMinor, r.currency) },
                          ]}
                        />
                      </div>
                    </details>
                  ) : null}
                </Card>
              ))}
            </div>
          )) : null}

          </section>

          {/* 2. Bills & Payments */}
          <section id="sec-billing" className="isp-profile-section">
            <div className="isp-profile-section-head">
              <button
                type="button"
                onClick={() => toggleSec('billing')}
                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--isp-font)' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.billing ? '▾' : '▸'}</span>
                  <h2 className="isp-profile-section-title">Bills &amp; payments</h2>
                </div>
                <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginTop: 2, paddingLeft: 18 }}>
                  Amount due:{' '}
                  <strong style={{ color: dueMinor > 0n ? 'var(--isp-danger)' : 'var(--isp-success)' }}>
                    {formatMinor(dueMinor, tenantCurrency)}
                  </strong>
                </div>
              </button>
              {perms.has('billing.payment.create') ? (
                <Button type="button" size="sm" onClick={() => setPayOpen(true)}>
                  Record Payment
                </Button>
              ) : null}
            </div>
            {openSecs.billing ? ((!p.billing.invoices?.length && !p.billing.payments?.length) ? (
              <EmptyState message="No bills or payments recorded yet." />
            ) : (
              <div className="isp-profile-split">
                <div>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--isp-muted)' }}>Bills</h3>
                  <Table
                    rows={p.billing.invoices ?? []}
                    emptyText="No bills yet."
                    columns={[
                      { key: 'num', header: 'Bill #', render: (i) => <strong>{i.invoiceNumber}</strong> },
                      {
                        key: 'status',
                        header: 'Status',
                        render: (i) => (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            <Badge tone={i.status === 'PAID' ? 'success' : i.status === 'VOID' ? 'neutral' : 'warning'}>{invStatusLabel(i.status)}</Badge>
                            {i.arising === 'TRUST_ACTIVATION' ? <Badge tone="info">Trust</Badge> : null}
                          </div>
                        ),
                      },
                      { key: 'total', header: 'Total', render: (i) => formatMinor(i.totalAmountMinor, i.currency) },
                      { key: 'due', header: 'Due', render: (i) => new Date(i.dueDate).toLocaleDateString() },
                    ]}
                  />
                </div>
                <div>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--isp-muted)' }}>Payments</h3>
                  <Table
                    rows={p.billing.payments ?? []}
                    emptyText="No payments yet."
                    columns={[
                      { key: 'rcp', header: 'Receipt #', render: (pm) => <strong>{pm.receiptNumber}</strong> },
                      { key: 'method', header: 'Method', render: (pm) => payMethodLabel(pm.method) },
                      { key: 'amt', header: 'Amount', render: (pm) => formatMinor(pm.amountMinor, pm.currency) },
                      { key: 'date', header: 'Date', render: (pm) => new Date(pm.paymentDate).toLocaleDateString() },
                    ]}
                  />
                </div>
              </div>
            )) : null}
          </section>

          {/* 3. Notes & Documents */}
          <CustomerEquipmentSection
            subscriberId={id}
            canRead={perms.has('inventory.stock.read')}
            canManage={perms.has('inventory.stock.adjust')}
          />

          <section id="sec-notes" className="isp-profile-section">
            <div className="isp-profile-section-head">
              <button
                type="button"
                onClick={() => toggleSec('notes')}
                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}
              >
                <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.notes ? '▾' : '▸'}</span>
                <h2 className="isp-profile-section-title">Notes &amp; documents</h2>
              </button>
            </div>
            {openSecs.notes ? (
            <div className="isp-profile-split">
              <div>
                <h3 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--isp-muted)' }}>Notes ({p.notes.length})</h3>
                {perms.has('subscriber.subscriber.update') ? (
                  <form onSubmit={(e) => void handleAddNote(e)} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                    <div style={{ flex: 1 }}>
                      <Input label="Add note" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} />
                    </div>
                    <div style={{ alignSelf: 'end', paddingBottom: 13 }}>
                      <Button type="submit" size="sm">Add</Button>
                    </div>
                  </form>
                ) : null}
                {p.notes.length === 0 ? (
                  <EmptyState message="No notes yet." />
                ) : (
                  p.notes.map((n) => (
                    <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--isp-border)' }}>
                      <div style={{ fontSize: 13.5 }}>{n.body}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--isp-muted)', marginTop: 2 }}>{new Date(n.createdAt).toLocaleString()}</div>
                    </div>
                  ))
                )}
              </div>
              <div>
                <h3 style={{ margin: '0 0 8px', fontSize: 13.5, color: 'var(--isp-muted)' }}>Documents ({p.documents.length})</h3>
                <Table
                  rows={p.documents}
                  emptyText="No documents attached yet."
                  columns={[
                    { key: 'type', header: 'Type', render: (d) => d.docType },
                    { key: 'label', header: 'Label', render: (d) => d.label },
                    { key: 'ver', header: 'Status', render: (d) => <Badge tone={d.verified ? 'success' : 'neutral'}>{d.verified ? 'Verified' : 'Pending'}</Badge> },
                  ]}
                />
              </div>
            </div>
            ) : null}
          </section>

          {/* 4. Customer Details (Collapsible) */}
          <details id="sec-details" className="isp-profile-collapse" open={openSecs.details} onToggle={(e) => { const el = e.currentTarget; setOpenSecs((s) => (s.details === el.open ? s : { ...s, details: el.open })); }}>
            <summary>
              <span>Customer details &amp; address</span>
              <span style={{ fontSize: 12, color: 'var(--isp-muted)', fontWeight: 500 }}>Click to expand</span>
            </summary>
            <div className="isp-detail-grid">
              <div className="isp-detail-item">
                <span className="isp-detail-label">Account type</span>
                <span className="isp-detail-value">{subTypeLabel(p.header.type)}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Legal name</span>
                <span className="isp-detail-value">{ov.legalName || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Company</span>
                <span className="isp-detail-value">{ov.companyName || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Secondary phone</span>
                <span className="isp-detail-value">{ov.secondaryPhone || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">ID</span>
                <span className="isp-detail-value">
                  {ov.identityType || ov.identityNumber ? `${ov.identityType ?? ''} ${ov.identityNumber ?? ''}`.trim() : '—'}{' '}
                  {ov.identityVerified ? <Badge tone="success">Verified</Badge> : null}
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Security deposit</span>
                <span className="isp-detail-value">{formatMinor(ov.depositMinor ?? '0', tenantCurrency)}</span>
              </div>
              <div className="isp-detail-item" style={{ gridColumn: '1 / -1' }}>
                <span className="isp-detail-label">Install address</span>
                <span className="isp-detail-value">{formatAddr(ov.installAddress)}</span>
              </div>
              <div className="isp-detail-item" style={{ gridColumn: '1 / -1' }}>
                <span className="isp-detail-label">Billing address</span>
                <span className="isp-detail-value">{formatAddr(ov.billingAddress)}</span>
              </div>
            </div>
          </details>

          {/* 5. Activity Log (Collapsible) */}
          <details id="sec-activity" className="isp-profile-collapse" open={openSecs.activity} onToggle={(e) => { const el = e.currentTarget; setOpenSecs((s) => (s.activity === el.open ? s : { ...s, activity: el.open })); }}>
            <summary>
              <span>Activity log ({p.activity.length})</span>
              <span style={{ fontSize: 12, color: 'var(--isp-muted)', fontWeight: 500 }}>Click to expand</span>
            </summary>
            <Table
              rows={p.activity}
              emptyText="No activity yet."
              columns={[
                { key: 'action', header: 'What happened', render: (a) => <strong>{a.action.replace(/[._]/g, ' ')}</strong> },
                { key: 'out', header: 'Result', render: (a) => <Badge tone={a.outcome === 'SUCCESS' ? 'success' : 'danger'}>{a.outcome === 'SUCCESS' ? 'Succeeded' : 'Blocked'}</Badge> },
                { key: 'at', header: 'Date & time', render: (a) => new Date(a.createdAt).toLocaleString() },
              ]}
            />
          </details>
        </div>
      </div>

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
              {
                value: '',
                label:
                  ownerPartnerRef && availablePackagesForSub.length === 0
                    ? 'No packages assigned to this partner'
                    : 'Select package…',
              },
              ...availablePackagesForSub.map((pkg) => ({ value: pkg.id, label: `${pkg.name} (${pkg.code})` })),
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
            <Input
              label={`Monthly Price (${tenantCurrency}, optional)`}
              type="text"
              inputMode="decimal"
              placeholder="Leave blank for package default"
              value={svcAgreedMinor}
              onChange={(e) => setSvcAgreedMinor(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 12 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={svcReqAct} onChange={(e) => setSvcReqAct(e.target.checked)} />
              Activate right away (30 days)
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={svcAutoRenew} onChange={(e) => setSvcAutoRenew(e.target.checked)} />
              Auto-renew
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setAddSvcOpen(false)}>Cancel</Button>
            <Button type="submit">{svcReqAct ? 'Add & Activate' : 'Add Service'}</Button>
          </div>
        </form>
      </Modal>

      {/* Activate Service Modal — default or custom expiry date+time, Paid or Unpaid (Trust) */}
      <Modal open={Boolean(activateTargetId)} title="Activate Customer" onClose={() => setActivateTargetId(null)}>
        <form onSubmit={(e) => void handleConfirmActivate(e)}>
          {allowCustomExpiry ? (
            <div className="isp-field">
              <span className="isp-label">Expiry</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button
                  type="button"
                  size="sm"
                  variant={activateExpiryMode === 'default' ? 'primary' : 'secondary'}
                  onClick={() => setActivateExpiryMode('default')}
                >
                  Default Period
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={activateExpiryMode === 'custom' ? 'primary' : 'secondary'}
                  onClick={() => {
                    setActivateExpiryMode('custom');
                    if (!activateCustomExpiry) {
                      const d = new Date(Date.now() + 30 * 86_400_000);
                      const pad = (n: number) => String(n).padStart(2, '0');
                      setActivateCustomExpiry(
                        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
                      );
                    }
                  }}
                >
                  Custom Expiry Date &amp; Time
                </Button>
              </div>
            </div>
          ) : null}

          {!allowCustomExpiry || activateExpiryMode === 'default' ? (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                {[
                  { days: '7', label: '7d' },
                  { days: '15', label: '15d' },
                  { days: '30', label: '1 Mo (30d)' },
                  { days: '90', label: '3 Mo (90d)' },
                  { days: '180', label: '6 Mo (180d)' },
                  { days: '365', label: '1 Yr (365d)' },
                ].map((pr) => (
                  <Button
                    key={pr.days}
                    type="button"
                    size="sm"
                    variant={activateDays === pr.days ? 'primary' : 'secondary'}
                    onClick={() => setActivateDays(pr.days)}
                  >
                    {pr.label}
                  </Button>
                ))}
              </div>
              <Input
                label="Days (1–365)"
                type="number"
                min={1}
                max={365}
                required
                value={activateDays}
                onChange={(e) => setActivateDays(e.target.value)}
              />
            </>
          ) : (
            <Input
              label="Custom Expiry Date & Time *"
              type="datetime-local"
              required
              value={activateCustomExpiry}
              onChange={(e) => setActivateCustomExpiry(e.target.value)}
            />
          )}

          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: 'var(--isp-bg-subtle, rgba(0,0,0,0.03))',
              marginBottom: 12,
              fontSize: 13,
            }}
          >
            {previewLoading ? (
              <span style={{ color: 'var(--isp-text-muted)' }}>Calculating price…</span>
            ) : prorationPreview ? (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ color: 'var(--isp-text-muted)' }}>Expires</span>
                  <strong>{new Date(prorationPreview.periodEnd).toLocaleString()}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--isp-text-muted)' }}>Customer price</span>
                  <strong style={{ color: 'var(--isp-success)' }}>
                    {formatMinor(
                      prorationPreview.suggestedCustomerMinor ?? prorationPreview.estimatedProratedMinor,
                      prorationPreview.currency,
                    )}
                  </strong>
                </div>
                {prorationPreview.estimatedWholesaleMinor && prorationPreview.estimatedWholesaleMinor !== '0' ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--isp-text-muted)' }}>Partner cost</span>
                    <strong>{formatMinor(prorationPreview.estimatedWholesaleMinor, prorationPreview.currency)}</strong>
                  </div>
                ) : null}
              </div>
            ) : (
              <span style={{ color: 'var(--isp-text-muted)' }}>Pick a period or expiry date &amp; time above.</span>
            )}
          </div>

          <div className="isp-field">
            <span className="isp-label">Payment</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                type="button"
                size="sm"
                variant={activatePayStatus === 'PAID' ? 'primary' : 'secondary'}
                onClick={() => setActivatePayStatus('PAID')}
              >
                Paid
              </Button>
              <Button
                type="button"
                size="sm"
                variant={activatePayStatus === 'TRUST' ? 'primary' : 'secondary'}
                onClick={() => setActivatePayStatus('TRUST')}
              >
                Unpaid (Trust)
              </Button>
            </div>
          </div>

          {activatePayStatus === 'TRUST' ? (
            <div className="isp-info-box" style={{ marginBottom: 12 }}>
              <Badge tone="info">Trust</Badge>{' '}
              Activates right away and tags the bill as <strong>Trust</strong> (unpaid) so you can collect later.
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gap: 8,
                padding: 12,
                borderRadius: 8,
                border: '1px solid var(--isp-border)',
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <Input
                  label={`Amount Received (${prorationPreview?.currency ?? tenantCurrency}) *`}
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 15.00"
                  required
                  value={actPayAmount}
                  onChange={(e) => setActPayAmount(e.target.value)}
                />
                <Select
                  label="How Paid"
                  value={actPayMethod}
                  onChange={(e) => setActPayMethod(e.target.value as 'CASH' | 'BANK_MANUAL')}
                  options={[
                    { value: 'CASH', label: 'Cash' },
                    { value: 'BANK_MANUAL', label: 'Bank Transfer' },
                  ]}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: canAssignCollector ? '1fr 1fr' : '1fr', gap: 8 }}>
                {canAssignCollector ? (
                  <Select
                    label="Who Received It"
                    value={actPayReceivedBy}
                    onChange={(e) => setActPayReceivedBy(e.target.value)}
                    options={[
                      ...(staffQuery.data ?? [])
                        .filter((s) => s.status === 'ACTIVE')
                        .map((s) => ({
                          value: s.userId,
                          label: s.userId === currentUserId ? `${s.name} (You)` : s.name,
                        })),
                    ]}
                  />
                ) : null}
                <Input
                  label="Reference / Slip # (optional)"
                  placeholder="e.g. Slip 1234"
                  value={actPayRef}
                  onChange={(e) => setActPayRef(e.target.value)}
                />
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setActivateTargetId(null)}>Cancel</Button>
            <Button type="submit" disabled={activateBusy}>
              {activateBusy
                ? 'Activating…'
                : activatePayStatus === 'TRUST'
                  ? 'Activate on Trust'
                  : 'Activate & Record Payment'}
            </Button>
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
              label={`Monthly Price (${editSvcTarget?.currency ?? tenantCurrency})`}
              type="text"
              inputMode="decimal"
              placeholder="e.g. 15.00"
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
                      {formatMinor(renewTarget.agreedMonthlyMinor, renewTarget.currency)}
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
                Estimated Price: <strong>{formatMinor(String(estMinor), renewTarget.currency)}</strong>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button type="button" variant="secondary" onClick={() => setRenewTarget(null)}>Cancel</Button>
                <Button type="submit">Confirm Renewal</Button>
              </div>
            </form>
          );
        })() : null}
      </Modal>

      {/* Activate from Partner Wallet Modal */}
      <Modal open={trustOpen} title="Activate from Partner Wallet" onClose={() => setTrustOpen(false)}>
        <form onSubmit={(e) => void handleTrustActivate(e)}>
          <Select
            label="Partner (wallet pays cost price)"
            required
            value={trustPartnerId}
            onChange={(e) => setTrustPartnerId(e.target.value)}
            options={[
              { value: '', label: 'Select partner…' },
              ...(partnersQuery.data ?? []).map((pt) => ({ value: pt.id, label: `${pt.name} (${pt.tier.replace(/_/g, ' ')})` })),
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
          <Input
            label={`Selling Price (${tenantCurrency}, optional)`}
            type="text"
            inputMode="decimal"
            placeholder="e.g. 15.00"
            value={trustRetailMinor}
            onChange={(e) => setTrustRetailMinor(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setTrustOpen(false)}>Cancel</Button>
            <Button type="submit">Activate Now</Button>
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
          <Input
            label={`Amount (${tenantCurrency}) *`}
            type="text"
            inputMode="decimal"
            placeholder="e.g. 100 or 50.25"
            required
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
          />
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
          {canAssignCollector ? (
            <Select
              label="Who Received It"
              value={payCollectorId}
              onChange={(e) => setPayCollectorId(e.target.value)}
              options={[
                ...(staffQuery.data ?? [])
                  .filter((s) => s.status === 'ACTIVE')
                  .map((s) => ({
                    value: s.userId,
                    label: s.userId === currentUserId ? `${s.name} (You)` : s.name,
                  })),
              ]}
            />
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button type="submit">Record Payment</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function CustomerEquipmentSection({
  subscriberId,
  canRead,
  canManage,
}: {
  subscriberId: string;
  canRead: boolean;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'CUSTOMER_OWN' | 'SOLD_TO_CUSTOMER' | 'PROVIDED_BY_ISP'>('PROVIDED_BY_ISP');
  const [whId, setWhId] = React.useState('');
  const [itemId, setItemId] = React.useState('');
  const [serialId, setSerialId] = React.useState('');
  const [extDesc, setExtDesc] = React.useState('');
  const [extSerial, setExtSerial] = React.useState('');
  const [qty, setQty] = React.useState('1');
  const [saving, setSaving] = React.useState(false);

  const [retTargetId, setRetTargetId] = React.useState<string | null>(null);
  const [retOutcome, setRetOutcome] = React.useState<'RETURNED' | 'WRITTEN_OFF'>('RETURNED');
  const [retWhId, setRetWhId] = React.useState('');
  const [retReason, setRetReason] = React.useState('');

  const eqQuery = useQuery({
    queryKey: ['inventory', 'subscriber-equipment', subscriberId],
    enabled: canRead,
    queryFn: async () =>
      (
        await api.get<{
          data: Array<{
            id: string;
            ownershipMode: string;
            status: string;
            quantity: number;
            externalDescription: string | null;
            externalSerial: string | null;
            item: { name: string; sku: string } | null;
            serialAsset: { serialNumber: string } | null;
          }>;
        }>(`/inventory/subscribers/${subscriberId}/equipment`)
      ).data,
  });

  const whQuery = useQuery({
    queryKey: ['inventory', 'warehouses', 'for-sub-eq'],
    enabled: (open || Boolean(retTargetId)) && canManage,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/inventory/warehouses')).data,
  });

  const itemsQuery = useQuery({
    queryKey: ['inventory', 'items', 'for-sub-eq'],
    enabled: open && canManage && mode !== 'CUSTOMER_OWN',
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; sku: string; trackingMode: string }> }>('/inventory/items')).data,
  });

  const serialsQuery = useQuery({
    queryKey: ['inventory', 'serials', 'for-sub-eq', whId],
    enabled: open && canManage && mode !== 'CUSTOMER_OWN' && Boolean(whId),
    queryFn: async () =>
      (
        await api.get<{ data: Array<{ id: string; serialNumber: string; itemId?: string; status: string; item: { sku: string; name: string } }> }>(
          `/inventory/serials?warehouseId=${whId}`,
        )
      ).data,
  });

  if (!canRead) return null;

  const rows = eqQuery.data ?? [];
  const selectedItem = (itemsQuery.data ?? []).find((i) => i.id === itemId);
  const availSerials = (serialsQuery.data ?? []).filter(
    (s) => s.status === 'IN_STOCK' && (!selectedItem || s.item.sku === selectedItem.sku),
  );

  async function handleAssign(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/inventory/equipment/assign', {
        subscriberId,
        ownershipMode: mode,
        ...(mode === 'CUSTOMER_OWN'
          ? { externalDescription: extDesc.trim() || 'Customer-owned device', externalSerial: extSerial.trim() || null }
          : {
              warehouseId: whId,
              itemId,
              quantity: Number(qty) || 1,
              ...(selectedItem?.trackingMode === 'SERIAL' ? { serialAssetId: serialId } : {}),
            }),
      });
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['inventory', 'subscriber-equipment', subscriberId] });
      toast.push('Equipment assigned.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not assign equipment.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleResolveReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!retTargetId) return;
    setSaving(true);
    try {
      await api.post(`/inventory/equipment/${retTargetId}/resolve`, {
        outcome: retOutcome,
        ...(retOutcome === 'RETURNED' ? { warehouseId: retWhId, condition: 'GOOD' } : {}),
        reason: retReason.trim(),
      });
      setRetTargetId(null);
      setRetReason('');
      await qc.invalidateQueries({ queryKey: ['inventory', 'subscriber-equipment', subscriberId] });
      toast.push(retOutcome === 'RETURNED' ? 'Marked returned to store.' : 'Marked written off.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update equipment.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="sec-equipment" className="isp-profile-section">
      <div className="isp-profile-section-head">
        <h2 className="isp-profile-section-title">Equipment ({rows.length})</h2>
        {canManage ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
            + Assign Equipment
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <EmptyState message="No router, ONU, or device assigned to this customer yet." />
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {rows.map((r) => (
            <Card key={r.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong>{r.item ? r.item.name : r.externalDescription ?? 'Customer device'}</strong>{' '}
                  <Badge tone={r.ownershipMode === 'PROVIDED_BY_ISP' ? 'info' : r.ownershipMode === 'SOLD_TO_CUSTOMER' ? 'success' : 'neutral'}>
                    {r.ownershipMode === 'PROVIDED_BY_ISP' ? 'Company-owned' : r.ownershipMode === 'SOLD_TO_CUSTOMER' ? 'Sold' : "Customer's own"}
                  </Badge>{' '}
                  <Badge tone={r.status === 'ASSIGNED' ? 'success' : 'neutral'}>{r.status}</Badge>
                  <div style={{ fontSize: 12.5, color: 'var(--isp-muted)', marginTop: 4 }}>
                    Serial: {r.serialAsset?.serialNumber ?? r.externalSerial ?? '—'} · Qty: {r.quantity}
                  </div>
                </div>
                {canManage && r.status === 'ASSIGNED' && r.ownershipMode === 'PROVIDED_BY_ISP' ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setRetTargetId(r.id)}>
                    Mark Returned / Lost
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} title="Assign Equipment" onClose={() => setOpen(false)}>
        <form onSubmit={(e) => void handleAssign(e)}>
          <Select
            label="Ownership"
            value={mode}
            onChange={(e) => setMode(e.target.value as 'CUSTOMER_OWN' | 'SOLD_TO_CUSTOMER' | 'PROVIDED_BY_ISP')}
            options={[
              { value: 'PROVIDED_BY_ISP', label: 'Company-owned (return on cancel)' },
              { value: 'SOLD_TO_CUSTOMER', label: 'Sold to customer' },
              { value: 'CUSTOMER_OWN', label: "Customer's own device (no stock impact)" },
            ]}
          />
          {mode === 'CUSTOMER_OWN' ? (
            <>
              <Input label="Device description" placeholder="e.g. TP-Link Archer C6" value={extDesc} onChange={(e) => setExtDesc(e.target.value)} />
              <Input label="Serial number (optional)" value={extSerial} onChange={(e) => setExtSerial(e.target.value)} />
            </>
          ) : (
            <>
              <Select label="Store / Van *" required value={whId} onChange={(e) => { setWhId(e.target.value); setSerialId(''); }} options={[
                { value: '', label: 'Select store…' },
                ...(whQuery.data ?? []).map((w) => ({ value: w.id, label: `${w.name} (${w.code})` })),
              ]} />
              <Select label="Item *" required value={itemId} onChange={(e) => { setItemId(e.target.value); setSerialId(''); }} options={[
                { value: '', label: 'Select item…' },
                ...(itemsQuery.data ?? []).map((i) => ({ value: i.id, label: `${i.name} (${i.sku})` })),
              ]} />
              {selectedItem?.trackingMode === 'SERIAL' ? (
                <Select label="Serial unit *" required value={serialId} onChange={(e) => setSerialId(e.target.value)} options={[
                  { value: '', label: 'Select serial…' },
                  ...availSerials.map((s) => ({ value: s.id, label: s.serialNumber })),
                ]} />
              ) : (
                <Input label="Quantity" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
              )}
            </>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Assign</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(retTargetId)} title="Confirm Equipment Return / Loss" onClose={() => setRetTargetId(null)}>
        <form onSubmit={(e) => void handleResolveReturn(e)}>
          <Select label="Outcome" value={retOutcome} onChange={(e) => setRetOutcome(e.target.value as 'RETURNED' | 'WRITTEN_OFF')} options={[
            { value: 'RETURNED', label: 'Physically returned to store' },
            { value: 'WRITTEN_OFF', label: 'Unrecovered / lost (write off)' },
          ]} />
          {retOutcome === 'RETURNED' ? (
            <Select label="Receive into store *" required value={retWhId} onChange={(e) => setRetWhId(e.target.value)} options={[
              { value: '', label: 'Select store…' },
              ...(whQuery.data ?? []).map((w) => ({ value: w.id, label: `${w.name} (${w.code})` })),
            ]} />
          ) : null}
          <Input label="Note / reason *" required placeholder="e.g. Collected by technician" value={retReason} onChange={(e) => setRetReason(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setRetTargetId(null)}>Cancel</Button>
            <Button type="submit" loading={saving}>Confirm</Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}

export default function SubscriberProfilePage() {
  const params = useParams<{ id: string }>();
  return (
    <AppShell>
      {(me) => (
        <ProfileContent
          id={params.id}
          perms={new Set(me.permissions)}
          currentUserId={me.user.id}
          isPartnerLogin={Boolean(me.context.partnerId)}
        />
      )}
    </AppShell>
  );
}
