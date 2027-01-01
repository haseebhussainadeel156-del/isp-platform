'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PartnerFormModal, type PartnerFormData, type PartnerTier } from '@/components/PartnerFormModal';
import { api } from '@/lib/api';
import { bigIntOrZero, formatMinor, parseMoneyToMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

const WALLET_TX_META: Record<string, { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  DEPOSIT: { label: 'Cash Added', tone: 'success' },
  TRANSFER: { label: 'Sent / Received', tone: 'neutral' },
  WITHDRAWAL: { label: 'Paid Out', tone: 'warning' },
  RETURN_TO_PARENT: { label: 'Returned to Parent', tone: 'neutral' },
  LOAN: { label: 'Loan Given', tone: 'warning' },
  PROMO: { label: 'Bonus Credit', tone: 'success' },
  LOAN_REPAYMENT: { label: 'Loan Repaid', tone: 'success' },
  IOU_CHARGE: { label: 'Reversal Charge', tone: 'danger' },
  IOU_REPAYMENT: { label: 'Owed Repaid', tone: 'success' },
  HOLD: { label: 'Put on Hold', tone: 'warning' },
  RELEASE: { label: 'Released', tone: 'success' },
  MARGIN_CREDIT: { label: 'Commission', tone: 'success' },
  WHOLESALE_DEBIT: { label: 'Activation Charge', tone: 'neutral' },
  REVERSAL: { label: 'Refund / Reversal', tone: 'danger' },
  ADJUSTMENT: { label: 'Manual Change', tone: 'neutral' },
};

type WalletActionType = 'deposit' | 'admin-credit' | 'withdraw' | 'transfer' | 'hold' | 'release-hold' | 'repay-loan';

interface PartnerProfile extends PartnerFormData {
  branch: { id: string; name: string; code: string } | null;
  membership: { id: string; name: string; email: string } | null;
  createdAt: string;
  updatedAt: string;
  subscriberCount: number;
  assignmentCount?: number;
  taxMode: 'TENANT_ONLY' | 'PARTNER_OVERRIDE';
  hasTaxOverride: boolean;
  parent: { id: string; name: string; code: string; tier: string } | null;
  children: Array<{
    id: string;
    name: string;
    code: string;
    tier: string;
    status: string;
    wallet?: { currency: string; availableBalanceMinor: string; iouBalanceMinor: string; loanBalanceMinor?: string } | null;
  }>;
  wallet: {
    id: string;
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    iouCapMinor: string;
    loanBalanceMinor?: string;
  } | null;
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

interface TaxConfigPayload {
  taxMode: 'TENANT_ONLY' | 'PARTNER_OVERRIDE';
  usingOverride: boolean;
  override: {
    registrationNumber?: string | null;
    taxExempt?: boolean;
    compound?: boolean;
    components?: TaxComponent[];
  } | null;
  tenantDefault: {
    registrationNumber: string | null;
    compound: boolean;
    components: TaxComponent[];
  };
}

function tierLabel(tier: string) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  if (tier === 'SUB_DEALER') return 'Sub-Dealer';
  return tier;
}

function PartnerProfileContent({ id, perms }: { id: string; perms: Set<string> }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const { currency: tenantCurrency } = useTenantCurrency();
  const [openSecs, setOpenSecs] = React.useState({
    details: false,
    downline: true,
    customers: true,
    rates: true,
    wallet: true,
    controls: true,
    tax: false,
    activity: false,
  });
  const toggleSec = (k: keyof typeof openSecs) =>
    setOpenSecs((prev) => ({ ...prev, [k]: !prev[k] }));
  const setAllSecs = (open: boolean) =>
    setOpenSecs({
      details: open,
      downline: open,
      customers: open,
      rates: open,
      wallet: open,
      controls: open,
      tax: open,
      activity: open,
    });

  const canCreate = perms.has('partner.partner.create');
  const canUpdate = perms.has('partner.partner.update');
  const canAssign = perms.has('catalog.price.assign');
  const canManageTax = perms.has('billing.tax.manage');
  const canReadBranches = perms.has('organization.branch.read');
  const canReadStaff = perms.has('identity.user.read');
  const canReadAudit = perms.has('system.audit.read');
  const canTopup = perms.has('partner.wallet.topup');
  const canAdjust = perms.has('partner.wallet.adjust');
  const canWithdraw = perms.has('partner.wallet.withdraw');

  const profileQuery = useQuery({
    queryKey: ['partners', 'profile', id],
    queryFn: async () => (await api.get<{ data: PartnerProfile }>(`/partners/${id}`)).data,
  });
  const allPartnersQuery = useQuery({
    queryKey: ['partners'],
    queryFn: async () => (await api.get<{ data: Array<{ id: string; name: string; code: string; tier: PartnerTier }> }>('/partners')).data,
  });
  const subsQuery = useQuery({
    queryKey: ['partners', 'subscribers', id],
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; reference: string; displayName: string; phone: string; status: string; serviceCount: number }> }>(`/partners/${id}/subscribers`)).data,
  });
  const walletQuery = useQuery({
    queryKey: ['partners', 'wallet', id],
    queryFn: async () =>
      (
        await api.get<{
          data: {
            wallet: {
              currency: string;
              availableBalanceMinor: string;
              pendingBalanceMinor: string;
              heldBalanceMinor: string;
              iouBalanceMinor: string;
              iouCapMinor: string;
              loanBalanceMinor?: string;
            };
            lines: Array<{ id: string; lineType: string; amountMinor: string; description: string | null; createdAt: string }>;
          };
        }>(`/partners/${id}/wallet`)
      ).data,
  });
  const assignmentsQuery = useQuery({
    queryKey: ['partners', 'assignments', id],
    queryFn: async () =>
      (
        await api.get<{
          data: {
            grandfatheringPolicy: string;
            assignments: Array<{
              id: string;
              packageName: string;
              packageCode: string;
              wholesaleMinor: string;
              resellerRetailMinor: string | null;
              currency: string;
              effectiveFrom: string;
              effectiveTo: string | null;
              reason: string | null;
            }>;
          };
        }>(`/partners/${id}/assignments`)
      ).data,
  });
  const packagesQuery = useQuery({
    queryKey: ['packages', 'for-partner-profile'],
    queryFn: async () => (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/packages')).data,
  });
  const parentPartnerIdForRates = profileQuery.data?.parentPartnerId ?? null;
  const parentAssignmentsQuery = useQuery({
    queryKey: ['partners', 'assignments', parentPartnerIdForRates],
    enabled: Boolean(parentPartnerIdForRates),
    queryFn: async () =>
      (
        await api.get<{
          data: {
            assignments: Array<{ packageId: string; effectiveTo: string | null }>;
          };
        }>(`/partners/${parentPartnerIdForRates}/assignments`)
      ).data,
  });
  const taxQuery = useQuery({
    queryKey: ['partners', 'tax-config', id],
    queryFn: async () => (await api.get<{ data: TaxConfigPayload }>(`/partners/${id}/tax-config`)).data,
  });
  const controlsQuery = useQuery({
    queryKey: ['partners', 'controls', id],
    queryFn: async () =>
      (
        await api.get<{
          data: {
            controls: {
              allowCreateCustomer: boolean;
              allowEditCustomer: boolean;
              allowDeleteCustomer: boolean;
              allowSetPackage: boolean;
              allowCustomExpiry: boolean;
              allowConnectionStatus: boolean;
              allowCreateDealer: boolean;
              allowDeleteDealer: boolean;
              allowCreateSubDealer: boolean;
              allowDeleteSubDealer: boolean;
              limitCustomersEnabled: boolean;
              maxCustomers: number | null;
              limitDealersEnabled: boolean;
              maxDealers: number | null;
              limitSubDealersEnabled: boolean;
              maxSubDealers: number | null;
              applyToSubPartners: boolean;
            };
            usage: { customers: number; dealers: number; subDealers: number };
          };
        }>(`/partners/${id}/controls`)
      ).data,
  });
  const [ctrlForm, setCtrlForm] = React.useState<{
    allowCreateCustomer: boolean;
    allowEditCustomer: boolean;
    allowDeleteCustomer: boolean;
    allowSetPackage: boolean;
    allowCustomExpiry: boolean;
    allowConnectionStatus: boolean;
    allowCreateDealer: boolean;
    allowDeleteDealer: boolean;
    allowCreateSubDealer: boolean;
    allowDeleteSubDealer: boolean;
    limitCustomersEnabled: boolean;
    maxCustomers: number | null;
    limitDealersEnabled: boolean;
    maxDealers: number | null;
    limitSubDealersEnabled: boolean;
    maxSubDealers: number | null;
    applyToSubPartners: boolean;
  }>({
    allowCreateCustomer: false,
    allowEditCustomer: false,
    allowDeleteCustomer: false,
    allowSetPackage: false,
    allowCustomExpiry: false,
    allowConnectionStatus: false,
    allowCreateDealer: false,
    allowDeleteDealer: false,
    allowCreateSubDealer: false,
    allowDeleteSubDealer: false,
    limitCustomersEnabled: false,
    maxCustomers: null,
    limitDealersEnabled: false,
    maxDealers: null,
    limitSubDealersEnabled: false,
    maxSubDealers: null,
    applyToSubPartners: false,
  });
  const [savingControls, setSavingControls] = React.useState(false);

  React.useEffect(() => {
    if (controlsQuery.data?.controls) {
      setCtrlForm(controlsQuery.data.controls);
    }
  }, [controlsQuery.data]);
  const auditQuery = useQuery({
    queryKey: ['audit', 'partner', id],
    enabled: canReadAudit,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; createdAt: string; actorType: string; action: string; outcome: string; metadata: unknown }> }>('/audit', { resourceId: id, limit: 50 })).data,
  });

  // Edit partner modal (strictly separated from read-only Overview view)
  const [editModalOpen, setEditModalOpen] = React.useState(false);

  // Create child downline modal
  const [childOpen, setChildOpen] = React.useState(false);
  const [childName, setChildName] = React.useState('');
  const [childCode, setChildCode] = React.useState('');
  const [childEmail, setChildEmail] = React.useState('');
  const [childPhone, setChildPhone] = React.useState('');

  // Reassign modal
  const [reassignOpen, setReassignOpen] = React.useState(false);
  const [reassignParentId, setReassignParentId] = React.useState('');
  const [reassignReason, setReassignReason] = React.useState('');

  // Rate form
  const [assignPkgId, setAssignPkgId] = React.useState('');
  const [wholesaleMinor, setWholesaleMinor] = React.useState('');
  const [resellerRetailMinor, setResellerRetailMinor] = React.useState('');
  const [rateEffectiveTo, setRateEffectiveTo] = React.useState('');
  const [rateReason, setRateReason] = React.useState('');
  const [editRate, setEditRate] = React.useState<{
    id: string;
    packageName: string;
    currency: string;
    wholesale: string;
    retail: string;
    effectiveTo: string;
    reason: string;
  } | null>(null);
  const [editRateBusy, setEditRateBusy] = React.useState(false);

  // Wallet action modal
  const [walletAction, setWalletAction] = React.useState<WalletActionType | null>(null);
  const [walletAmount, setWalletAmount] = React.useState('');
  const [walletDesc, setWalletDesc] = React.useState('');
  const [creditKind, setCreditKind] = React.useState<'PROMO' | 'LOAN'>('LOAN');
  const [transferToId, setTransferToId] = React.useState('');
  const [walletTypeFilter, setWalletTypeFilter] = React.useState('ALL');
  const [walletBusy, setWalletBusy] = React.useState(false);
  const [releasingPending, setReleasingPending] = React.useState(false);

  // Tax override form
  const [taxReg, setTaxReg] = React.useState('');
  const [taxExempt, setTaxExempt] = React.useState(false);
  const [taxCompound, setTaxCompound] = React.useState(false);
  const [taxComponents, setTaxComponents] = React.useState<TaxComponent[]>([]);

  React.useEffect(() => {
    if (taxQuery.data?.override) {
      setTaxReg(taxQuery.data.override.registrationNumber ?? '');
      setTaxExempt(Boolean(taxQuery.data.override.taxExempt));
      setTaxCompound(Boolean(taxQuery.data.override.compound));
      setTaxComponents(taxQuery.data.override.components ?? []);
    } else if (taxQuery.data) {
      setTaxReg('');
      setTaxExempt(false);
      setTaxCompound(taxQuery.data.tenantDefault.compound);
      setTaxComponents(taxQuery.data.tenantDefault.components ?? []);
    }
  }, [taxQuery.data]);

  if (profileQuery.isLoading) return <LoadingState message="Loading partner profile…" />;
  if (profileQuery.isError || !profileQuery.data) {
    return <ErrorState message="Could not load partner profile." onRetry={() => void profileQuery.refetch()} />;
  }

  const p = profileQuery.data;
  const children = p.children ?? [];
  const subscriberCount = p.subscriberCount ?? 0;
  const assignmentCount = p.assignmentCount ?? 0;
  const childTier = p.tier === 'FRANCHISE' ? 'DEALER' : p.tier === 'DEALER' ? 'SUB_DEALER' : null;
  const effectiveCurrency = p.wallet?.currency ?? tenantCurrency;
  const hasIou = Boolean(p.wallet && p.wallet.iouBalanceMinor !== '0');

  async function handleCreateChild(e: React.FormEvent) {
    e.preventDefault();
    if (!childTier) return;
    try {
      await api.post('/partners', {
        name: childName.trim(),
        code: childCode.trim(),
        tier: childTier,
        parentPartnerId: p.id,
        branchId: p.branchId,
        contactEmail: childEmail.trim() || null,
        contactPhone: childPhone.trim() || null,
        currency: effectiveCurrency,
      });
      setChildOpen(false);
      setChildName('');
      setChildCode('');
      setChildEmail('');
      setChildPhone('');
      await qc.invalidateQueries({ queryKey: ['partners'] });
      toast.push(`${tierLabel(childTier)} created under ${p.name}.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to create downline partner', 'error');
    }
  }

  async function handleReassign(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post(`/partners/${id}/reassign-parent`, {
        newParentPartnerId: reassignParentId || null,
        reason: reassignReason.trim(),
      });
      setReassignOpen(false);
      await qc.invalidateQueries({ queryKey: ['partners'] });
      await qc.invalidateQueries({ queryKey: ['audit', 'partner', id] });
      toast.push('Downline reassigned (rate chain validated).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Reassignment blocked', 'error');
    }
  }

  async function handleAssignRate(e: React.FormEvent) {
    e.preventDefault();
    if (!assignPkgId) return;
    const wsMinor = parseMoneyToMinor(wholesaleMinor);
    if (!wsMinor) {
      toast.push('Please enter a valid wholesale price (for example 10 or 12.50).', 'error');
      return;
    }
    const retMinor = resellerRetailMinor.trim() ? parseMoneyToMinor(resellerRetailMinor) : null;
    if (resellerRetailMinor.trim() && !retMinor) {
      toast.push('Please enter a valid selling price (for example 15 or 19.99).', 'error');
      return;
    }
    try {
      await api.post(`/partners/${id}/assignments`, {
        packageId: assignPkgId,
        wholesaleMinor: wsMinor,
        resellerRetailMinor: retMinor,
        currency: effectiveCurrency,
        effectiveTo: rateEffectiveTo.trim() ? new Date(`${rateEffectiveTo}T23:59:59.000Z`).toISOString() : null,
        reason: rateReason.trim() || null,
      });
      setWholesaleMinor('');
      setResellerRetailMinor('');
      setRateEffectiveTo('');
      setRateReason('');
      await qc.invalidateQueries({ queryKey: ['partners', 'assignments', id] });
      toast.push('Package rate saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not save rate.', 'error');
    }
  }

  async function handleEditRateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editRate) return;
    const wsMinor = parseMoneyToMinor(editRate.wholesale);
    if (!wsMinor) {
      toast.push('Please enter a valid cost price (for example 10 or 12.50).', 'error');
      return;
    }
    const retMinor = editRate.retail.trim() ? parseMoneyToMinor(editRate.retail) : null;
    if (editRate.retail.trim() && !retMinor) {
      toast.push('Please enter a valid selling price (for example 15 or 19.99).', 'error');
      return;
    }
    setEditRateBusy(true);
    try {
      await api.patch(`/partners/${id}/assignments/${editRate.id}`, {
        wholesaleMinor: wsMinor,
        resellerRetailMinor: retMinor,
        effectiveTo: editRate.effectiveTo.trim()
          ? new Date(`${editRate.effectiveTo}T23:59:59.000Z`).toISOString()
          : null,
        reason: editRate.reason.trim() || null,
      });
      setEditRate(null);
      await qc.invalidateQueries({ queryKey: ['partners', 'assignments', id] });
      toast.push('Package rate updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update rate.', 'error');
    } finally {
      setEditRateBusy(false);
    }
  }

  async function handleStopRate(assignmentId: string, packageName: string) {
    if (!window.confirm(`Stop using "${packageName}" for this partner from today? Past history stays safe.`)) return;
    try {
      await api.patch(`/partners/${id}/assignments/${assignmentId}`, {
        effectiveTo: new Date().toISOString(),
      });
      await qc.invalidateQueries({ queryKey: ['partners', 'assignments', id] });
      toast.push(`Stopped "${packageName}" for this partner.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not stop rate.', 'error');
    }
  }

  async function handleRemoveRate(assignmentId: string, packageName: string) {
    if (!window.confirm(`Remove "${packageName}" from this partner's rate list?`)) return;
    try {
      await api.delete(`/partners/${id}/assignments/${assignmentId}`);
      await qc.invalidateQueries({ queryKey: ['partners', 'assignments', id] });
      toast.push(`Removed "${packageName}".`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not remove rate.', 'error');
    }
  }

  async function handleToggleStatus(nextStatus: 'ACTIVE' | 'SUSPENDED') {
    const label = nextStatus === 'SUSPENDED' ? 'pause' : 'activate';
    if (nextStatus === 'SUSPENDED' && !window.confirm(`Pause "${p.name}"? They won't be able to get new customers until you activate them again.`)) {
      return;
    }
    try {
      await api.patch(`/partners/${id}`, { status: nextStatus });
      await qc.invalidateQueries({ queryKey: ['partners'] });
      await qc.invalidateQueries({ queryKey: ['audit', 'partner', id] });
      toast.push(`Partner ${label === 'pause' ? 'paused' : 'activated'}.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update partner status.', 'error');
    }
  }

  async function handleDeletePartner() {
    if (!window.confirm(`Permanently delete "${p.name}"? This only works if they have no partners under them, no customers, and no money history.`)) {
      return;
    }
    try {
      await api.delete(`/partners/${id}`);
      await qc.invalidateQueries({ queryKey: ['partners'] });
      toast.push(`Deleted "${p.name}".`, 'success');
      router.push('/partners');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not delete partner.', 'error');
    }
  }

  async function handleWalletSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!walletAction) return;
    const minor = parseMoneyToMinor(walletAmount);
    if (!minor) {
      toast.push('Please enter a valid amount (for example 100 or 50.25).', 'error');
      return;
    }
    if (walletAction === 'transfer' && !transferToId) {
      toast.push('Please select who should receive the money.', 'error');
      return;
    }
    const idempotencyKey = `${walletAction}:${id}:${Date.now()}`;
    setWalletBusy(true);
    try {
      const body: Record<string, unknown> = {
        amountMinor: minor,
        idempotencyKey,
        description: walletDesc.trim() || undefined,
      };
      if (walletAction === 'admin-credit') body.creditKind = creditKind;
      if (walletAction === 'transfer') body.toPartnerId = transferToId;
      await api.post(`/wallets/${id}/${walletAction}`, body);
      setWalletAction(null);
      setWalletAmount('');
      setWalletDesc('');
      await qc.invalidateQueries({ queryKey: ['partners', 'wallet', id] });
      await qc.invalidateQueries({ queryKey: ['partners', 'profile', id] });
      toast.push('Wallet updated successfully.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not update wallet.', 'error');
    } finally {
      setWalletBusy(false);
    }
  }

  async function handleReleasePending() {
    setReleasingPending(true);
    try {
      const res = await api.post<{ data: { releasedCount: number; releasedAmountMinor: string } }>(
        '/wallets/release-pending',
        {},
      );
      await qc.invalidateQueries({ queryKey: ['partners', 'wallet', id] });
      await qc.invalidateQueries({ queryKey: ['partners', 'profile', id] });
      if (res.data.releasedCount === 0) {
        toast.push('No commissions are ready to release right now.', 'success');
      } else {
        toast.push(
          `Released ${res.data.releasedCount} commission(s) totaling ${formatMinor(res.data.releasedAmountMinor, effectiveCurrency)}.`,
          'success',
        );
      }
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not release commissions.', 'error');
    } finally {
      setReleasingPending(false);
    }
  }

  async function handleSaveTaxOverride(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.put(`/partners/${id}/tax-config`, {
        registrationNumber: taxReg.trim() || null,
        taxExempt,
        compound: taxCompound,
        components: taxComponents,
      });
      await qc.invalidateQueries({ queryKey: ['partners', 'tax-config', id] });
      await qc.invalidateQueries({ queryKey: ['partners', 'profile', id] });
      toast.push('Partner tax override saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save tax override', 'error');
    }
  }

  const availBal = bigIntOrZero(p.wallet?.availableBalanceMinor);
  const pendingBal = bigIntOrZero(p.wallet?.pendingBalanceMinor);
  const heldBal = bigIntOrZero(p.wallet?.heldBalanceMinor);
  const iouBal = bigIntOrZero(p.wallet?.iouBalanceMinor);
  const loanBal = bigIntOrZero(p.wallet?.loanBalanceMinor);
  const canWithdrawBal = iouBal > 0n ? 0n : availBal > loanBal ? availBal - loanBal : 0n;

  return (
    <div>
      <div style={{ marginBottom: 12, fontSize: 13 }}>
        <Link
          href={p.tier === 'FRANCHISE' ? '/partners/franchises' : p.tier === 'DEALER' ? '/partners/dealers' : '/partners/sub-dealers'}
          style={{ color: 'var(--isp-primary)', fontWeight: 600 }}
        >
          ← Back to {tierLabel(p.tier)}s
        </Link>
      </div>

      <div className="isp-profile-layout">
        {/* Sticky Left Summary Rail */}
        <aside className="isp-profile-rail">
          <div className="isp-profile-identity">
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <h1 style={{ margin: 0, fontSize: 20, wordBreak: 'break-word' }}>{p.name}</h1>
                <div style={{ fontSize: 12.5, color: 'var(--isp-muted)', marginTop: 2 }}>
                  {tierLabel(p.tier)} · {p.code}
                </div>
              </div>
              <Badge tone={p.status === 'ACTIVE' ? 'success' : p.status === 'SUSPENDED' ? 'warning' : 'danger'}>
                {p.status === 'ACTIVE' ? 'Active' : p.status === 'SUSPENDED' ? 'Paused' : 'Inactive'}
              </Badge>
            </div>

            <div className="isp-profile-meta">
              <div>
                Parent:{' '}
                {p.parent ? (
                  <Link href={`/partners/${p.parent.id}`} style={{ fontWeight: 600 }}>
                    {p.parent.name}
                  </Link>
                ) : (
                  <strong style={{ color: 'var(--isp-text)' }}>Direct company</strong>
                )}
              </div>
              <div>Branch: <strong style={{ color: 'var(--isp-text)' }}>{p.branch ? p.branch.name : 'All branches'}</strong></div>
              {p.contactPhone ? <div>{p.contactPhone}</div> : null}
              {p.contactEmail ? <div>{p.contactEmail}</div> : null}
            </div>

            <div className="isp-profile-stats">
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Ready to use</span>
                <span className="isp-profile-stat-value" style={{ color: 'var(--isp-success)' }}>
                  {formatMinor(availBal, effectiveCurrency)}
                </span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Pending (2 hrs)</span>
                <span className="isp-profile-stat-value">{formatMinor(pendingBal, effectiveCurrency)}</span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">On hold</span>
                <span className="isp-profile-stat-value">{formatMinor(heldBal, effectiveCurrency)}</span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Owed back</span>
                <span className="isp-profile-stat-value" style={{ color: iouBal > 0n ? 'var(--isp-danger)' : undefined }}>
                  {formatMinor(iouBal, effectiveCurrency)}
                </span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Loan balance</span>
                <span className="isp-profile-stat-value" style={{ color: loanBal > 0n ? 'var(--isp-warning)' : undefined }}>
                  {formatMinor(loanBal, effectiveCurrency)}
                </span>
              </div>
              <div className="isp-profile-stat">
                <span className="isp-profile-stat-label">Can withdraw</span>
                <span className="isp-profile-stat-value">{formatMinor(canWithdrawBal, effectiveCurrency)}</span>
              </div>
            </div>

            <div className="isp-profile-actions">
              {p.tier === 'FRANCHISE' && canTopup ? (
                <Button type="button" size="sm" onClick={() => setWalletAction('deposit')}>
                  Add Cash
                </Button>
              ) : null}
              {p.tier !== 'SUB_DEALER' && canAdjust ? (
                <Button
                  type="button"
                  size="sm"
                  variant={p.tier === 'FRANCHISE' ? 'secondary' : 'primary'}
                  onClick={() => {
                    setTransferToId('');
                    setWalletAction('transfer');
                  }}
                >
                  {p.tier === 'FRANCHISE' ? 'Send to Dealer' : 'Send to Sub-Dealer'}
                </Button>
              ) : null}
              <div className="isp-profile-actions-row">
                {p.tier === 'FRANCHISE' && canAdjust ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => { setCreditKind('LOAN'); setWalletAction('admin-credit'); }}>
                    Loan / Bonus
                  </Button>
                ) : null}
                {canWithdraw ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('withdraw')}>
                    {p.tier === 'FRANCHISE' ? 'Withdraw' : 'Return up'}
                  </Button>
                ) : null}
              </div>
              <div className="isp-profile-actions-row">
                {canUpdate ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setEditModalOpen(true)}>
                    Edit
                  </Button>
                ) : null}
                {canUpdate ? (
                  p.status === 'ACTIVE' ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => void handleToggleStatus('SUSPENDED')}>
                      Pause
                    </Button>
                  ) : (
                    <Button type="button" size="sm" onClick={() => void handleToggleStatus('ACTIVE')}>
                      Activate
                    </Button>
                  )
                ) : null}
              </div>
              {canUpdate && p.tier !== 'FRANCHISE' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setReassignParentId(p.parentPartnerId ?? '');
                    setReassignReason('');
                    setReassignOpen(true);
                  }}
                >
                  Change Parent
                </Button>
              ) : null}
              {canUpdate ? (
                <Button type="button" size="sm" variant="danger" onClick={() => void handleDeletePartner()}>
                  Delete
                </Button>
              ) : null}
            </div>
          </div>

          <nav className="isp-profile-jump" aria-label="Jump to section">
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 6px 6px', borderBottom: '1px solid var(--isp-border)', marginBottom: 4 }}>
              <button type="button" className="isp-col-reset" onClick={() => setAllSecs(true)}>
                Expand all
              </button>
              <button type="button" className="isp-col-reset" onClick={() => setAllSecs(false)}>
                Collapse all
              </button>
            </div>
            <a href="#sec-wallet" onClick={() => setOpenSecs((s) => ({ ...s, wallet: true }))}><span>Wallet &amp; history</span></a>
            <a href="#sec-rates" onClick={() => setOpenSecs((s) => ({ ...s, rates: true }))}>
              <span>Package rates</span>
              <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{assignmentCount}</span>
            </a>
            {childTier ? (
              <a href="#sec-downline" onClick={() => setOpenSecs((s) => ({ ...s, downline: true }))}>
                <span>{tierLabel(childTier)}s</span>
                <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{children.length}</span>
              </a>
            ) : null}
            <a href="#sec-customers" onClick={() => setOpenSecs((s) => ({ ...s, customers: true }))}>
              <span>Customers</span>
              <span style={{ color: 'var(--isp-muted)', fontSize: 12 }}>{subscriberCount}</span>
            </a>
            <a href="#sec-controls" onClick={() => setOpenSecs((s) => ({ ...s, controls: true }))}><span>Permissions &amp; limits</span></a>
            <a href="#sec-details" onClick={() => setOpenSecs((s) => ({ ...s, details: true }))}><span>Business details</span></a>
            <a href="#sec-tax" onClick={() => setOpenSecs((s) => ({ ...s, tax: true }))}><span>Tax settings</span></a>
            {canReadAudit ? <a href="#sec-activity" onClick={() => setOpenSecs((s) => ({ ...s, activity: true }))}><span>Activity log</span></a> : null}
          </nav>
        </aside>

        {/* Main Scrollable Stream */}
        <div className="isp-profile-stream">
      <details id="sec-details" className="isp-profile-collapse" open={openSecs.details} onToggle={(e) => { const el = e.currentTarget; setOpenSecs((s) => (s.details === el.open ? s : { ...s, details: el.open })); }}>
        <summary>
          <span>Business details &amp; notes</span>
          <span style={{ fontSize: 12, color: 'var(--isp-muted)', fontWeight: 500 }}>Click to expand</span>
        </summary>
        <div style={{ display: 'grid', gap: 14 }}>
          <Card>
            <h2 style={{ margin: '0 0 12px', fontSize: 15 }}>Business Identity &amp; Hierarchy</h2>
            <div className="isp-detail-grid">
              <div className="isp-detail-item">
                <span className="isp-detail-label">Display Name</span>
                <span className="isp-detail-value"><strong>{p.name}</strong></span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Partner Code</span>
                <span className="isp-detail-value"><code>{p.code}</code></span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Tier</span>
                <span className="isp-detail-value">{tierLabel(p.tier)}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Status</span>
                <span className="isp-detail-value">
                  <Badge tone={p.status === 'ACTIVE' ? 'success' : 'danger'}>{p.status}</Badge>
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Legal / Company Name</span>
                <span className="isp-detail-value">{p.companyName || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Owner / Contact Person</span>
                <span className="isp-detail-value">{p.ownerName || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">CNIC / National ID / Reg #</span>
                <span className="isp-detail-value">{p.identityNumber || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Tax / NTN / GST #</span>
                <span className="isp-detail-value">{p.taxNumber || '—'}</span>
              </div>
            </div>
          </Card>

          <Card>
            <h2 style={{ margin: '0 0 12px', fontSize: 15 }}>Contact &amp; Location</h2>
            <div className="isp-detail-grid">
              <div className="isp-detail-item">
                <span className="isp-detail-label">Contact Email</span>
                <span className="isp-detail-value">{p.contactEmail || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Primary Phone</span>
                <span className="isp-detail-value">{p.contactPhone || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Secondary / WhatsApp</span>
                <span className="isp-detail-value">{p.secondaryPhone || '—'}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">City</span>
                <span className="isp-detail-value">{p.city || '—'}</span>
              </div>
              <div className="isp-detail-item" style={{ gridColumn: '1 / -1' }}>
                <span className="isp-detail-label">Office / Street Address</span>
                <span className="isp-detail-value">{p.address || '—'}</span>
              </div>
            </div>
          </Card>

          <Card>
            <h2 style={{ margin: '0 0 12px', fontSize: 15 }}>Operations &amp; Wallet Summary</h2>
            <div className="isp-detail-grid">
              <div className="isp-detail-item">
                <span className="isp-detail-label">Assigned Branch</span>
                <span className="isp-detail-value">
                  {p.branch ? `${p.branch.name} (${p.branch.code})` : 'All / HQ'}
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Linked Staff Login</span>
                <span className="isp-detail-value">
                  {p.membership ? `${p.membership.name} (${p.membership.email})` : '—'}
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Ready to Use</span>
                <span className="isp-detail-value">
                  {p.wallet ? formatMinor(p.wallet.availableBalanceMinor, p.wallet.currency) : '—'}
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Loan Balance</span>
                <span className="isp-detail-value">
                  {p.wallet ? formatMinor(p.wallet.loanBalanceMinor ?? '0', p.wallet.currency) : '—'}
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Created</span>
                <span className="isp-detail-value">{new Date(p.createdAt).toLocaleString()}</span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Last Updated</span>
                <span className="isp-detail-value">{new Date(p.updatedAt).toLocaleString()}</span>
              </div>
            </div>
          </Card>

          {p.notes ? (
            <Card>
              <h2 style={{ margin: '0 0 8px', fontSize: 15 }}>Internal Notes</h2>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 14 }}>{p.notes}</p>
            </Card>
          ) : null}
        </div>
      </details>

      <div style={{ marginBottom: 18 }}>
        <PartnerAreasCard
          partnerId={p.id}
          branchId={p.branchId}
          canEdit={canUpdate}
          canReadAreas={perms.has('organization.area.read')}
        />
      </div>

      <section id="sec-downline" className="isp-profile-section">
        <div className="isp-profile-section-head">
          <button type="button" onClick={() => toggleSec('downline')} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}>
            <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.downline ? '▾' : '▸'}</span>
            <h2 className="isp-profile-section-title">Downline partners ({children.length})</h2>
          </button>
        </div>
        {openSecs.downline ? (
        <div>
          {canCreate && childTier ? (
            (() => {
              const ctrl = controlsQuery.data?.controls;
              const usage = controlsQuery.data?.usage;
              const isDealerChild = childTier === 'DEALER';
              const allowed = !ctrl || (isDealerChild ? ctrl.allowCreateDealer : ctrl.allowCreateSubDealer);
              const limitFull =
                ctrl && usage
                  ? isDealerChild
                    ? ctrl.limitDealersEnabled && typeof ctrl.maxDealers === 'number' && usage.dealers >= ctrl.maxDealers
                    : ctrl.limitSubDealersEnabled && typeof ctrl.maxSubDealers === 'number' && usage.subDealers >= ctrl.maxSubDealers
                  : false;
              if (!allowed) return null;
              if (limitFull) {
                return (
                  <div className="isp-info-box" style={{ marginBottom: 10 }}>
                    {tierLabel(childTier)} limit reached. Increase the limit in <strong>Permissions &amp; Limits</strong> to add more.
                  </div>
                );
              }
              return (
                <div style={{ marginBottom: 10 }}>
                  <Button type="button" size="sm" onClick={() => setChildOpen(true)}>
                    + Add {tierLabel(childTier)}
                  </Button>
                </div>
              );
            })()
          ) : null}
          <Table
            rows={children}
            emptyText={p.tier === 'SUB_DEALER' ? 'Sub-Dealers are the lowest tier and have no downline partners.' : 'No downline partners assigned yet.'}
            columns={[
              {
                key: 'name',
                header: 'Partner',
                render: (c) => (
                  <Link href={`/partners/${c.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                    {c.name}
                  </Link>
                ),
              },
              { key: 'code', header: 'Code', render: (c) => c.code },
              { key: 'tier', header: 'Tier', render: (c) => <Badge tone="info">{tierLabel(c.tier)}</Badge> },
              {
                key: 'wallet',
                header: 'Wallet Balance',
                render: (c) =>
                  c.wallet ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <strong>{formatMinor(c.wallet.availableBalanceMinor, c.wallet.currency)}</strong>
                      {c.wallet.iouBalanceMinor !== '0' ? (
                        <span style={{ fontSize: 11, color: 'var(--isp-danger)' }}>
                          Owed back: {formatMinor(c.wallet.iouBalanceMinor)}
                        </span>
                      ) : null}
                      {c.wallet.loanBalanceMinor && c.wallet.loanBalanceMinor !== '0' ? (
                        <span style={{ fontSize: 11, color: 'var(--isp-warning, #b45309)' }}>
                          Loan: {formatMinor(c.wallet.loanBalanceMinor)}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    '—'
                  ),
              },
              { key: 'status', header: 'Status', render: (c) => <Badge tone={c.status === 'ACTIVE' ? 'success' : c.status === 'SUSPENDED' ? 'warning' : 'danger'}>{c.status === 'ACTIVE' ? 'Active' : c.status === 'SUSPENDED' ? 'Paused' : 'Inactive'}</Badge> },
              {
                key: 'act',
                header: '',
                render: (c) =>
                  canAdjust ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setTransferToId(c.id);
                        setWalletAction('transfer');
                      }}
                    >
                      Send Money
                    </Button>
                  ) : null,
              },
            ]}
          />
        </div>
        ) : null}
      </section>

      <section id="sec-customers" className="isp-profile-section">
        <div className="isp-profile-section-head">
          <button type="button" onClick={() => toggleSec('customers')} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}>
            <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.customers ? '▾' : '▸'}</span>
            <h2 className="isp-profile-section-title">Assigned customers ({subscriberCount})</h2>
          </button>
        </div>
      {openSecs.customers ? (subsQuery.isError ? (
          <ErrorState message="Could not load assigned subscribers." onRetry={() => void subsQuery.refetch()} />
        ) : (
          <Table
            loading={subsQuery.isLoading}
            rows={subsQuery.data ?? []}
            emptyText="No customers assigned to this partner yet."
            columns={[
              {
                key: 'ref',
                header: 'Reference',
                render: (s) => (
                  <Link href={`/subscribers/${s.id}`} style={{ fontWeight: 600, color: 'var(--isp-primary)' }}>
                    {s.reference}
                  </Link>
                ),
              },
              { key: 'name', header: 'Name', render: (s) => s.displayName },
              { key: 'phone', header: 'Phone', render: (s) => s.phone },
              { key: 'services', header: 'Plans', render: (s) => s.serviceCount },
              { key: 'status', header: 'Status', render: (s) => <Badge tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}>{s.status}</Badge> },
            ]}
          />
        )) : null}
      </section>

      <section id="sec-rates" className="isp-profile-section">
        <div className="isp-profile-section-head">
          <button type="button" onClick={() => toggleSec('rates')} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}>
            <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.rates ? '▾' : '▸'}</span>
            <h2 className="isp-profile-section-title">Package rates ({assignmentCount})</h2>
          </button>
        </div>
      {openSecs.rates ? (assignmentsQuery.isError ? (
          <ErrorState message="Could not load rate assignments." onRetry={() => void assignmentsQuery.refetch()} />
        ) : (
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
                Currency: <Badge tone="info">{effectiveCurrency}</Badge>
              </div>
              <Link href="/packages">
                <Button type="button" size="sm" variant="secondary">Manage Packages →</Button>
              </Link>
            </div>
            <Table
              rows={assignmentsQuery.data?.assignments ?? []}
              emptyText="No package rates assigned yet."
              columns={[
                { key: 'pkg', header: 'Package', render: (a) => `${a.packageName} (${a.packageCode})` },
                {
                  key: 'status',
                  header: 'Status',
                  render: (a) => {
                    const ended = Boolean(a.effectiveTo && new Date(a.effectiveTo) <= new Date());
                    return <Badge tone={ended ? 'neutral' : 'success'}>{ended ? 'Ended' : 'Active'}</Badge>;
                  },
                },
                { key: 'ws', header: 'Cost Price', render: (a) => formatMinor(a.wholesaleMinor, a.currency) },
                { key: 'ret', header: 'Selling Price', render: (a) => (a.resellerRetailMinor ? formatMinor(a.resellerRetailMinor, a.currency) : '—') },
                {
                  key: 'profit',
                  header: 'Profit',
                  render: (a) => {
                    if (!a.resellerRetailMinor) return '—';
                    const diff = bigIntOrZero(a.resellerRetailMinor) - bigIntOrZero(a.wholesaleMinor);
                    return (
                      <strong style={{ color: diff >= 0n ? 'var(--isp-success)' : 'var(--isp-danger)' }}>
                        {formatMinor(diff, a.currency)}
                      </strong>
                    );
                  },
                },
                { key: 'eff', header: 'Dates', render: (a) => `${new Date(a.effectiveFrom).toLocaleDateString()}${a.effectiveTo ? ` → ${new Date(a.effectiveTo).toLocaleDateString()}` : ''}` },
                { key: 'reason', header: 'Note', render: (a) => a.reason ?? '—' },
                ...(canAssign
                  ? [
                      {
                        key: 'actions',
                        header: 'Actions',
                        render: (a: NonNullable<typeof assignmentsQuery.data>['assignments'][number]) => {
                          const ended = Boolean(a.effectiveTo && new Date(a.effectiveTo) <= new Date());
                          return (
                            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  setEditRate({
                                    id: a.id,
                                    packageName: `${a.packageName} (${a.packageCode})`,
                                    currency: a.currency,
                                    wholesale: formatMinor(a.wholesaleMinor).replace(/,/g, ''),
                                    retail: a.resellerRetailMinor ? formatMinor(a.resellerRetailMinor).replace(/,/g, '') : '',
                                    effectiveTo: a.effectiveTo ? a.effectiveTo.slice(0, 10) : '',
                                    reason: a.reason ?? '',
                                  })
                                }
                              >
                                Edit
                              </Button>
                              {!ended ? (
                                <Button type="button" size="sm" variant="ghost" onClick={() => void handleStopRate(a.id, a.packageName)}>
                                  Stop
                                </Button>
                              ) : null}
                              <Button type="button" size="sm" variant="danger" onClick={() => void handleRemoveRate(a.id, a.packageName)}>
                                Remove
                              </Button>
                            </div>
                          );
                        },
                      },
                    ]
                  : []),
              ]}
            />
            {canAssign ? (
              <form onSubmit={(e) => void handleAssignRate(e)} style={{ marginTop: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                  <Select
                    label="Package"
                    required
                    value={assignPkgId}
                    onChange={(e) => setAssignPkgId(e.target.value)}
                    options={[
                      { value: '', label: 'Select package…' },
                      ...(() => {
                        const allPkgs = packagesQuery.data ?? [];
                        if (!p.parentPartnerId) {
                          return allPkgs.map((pkg) => ({ value: pkg.id, label: `${pkg.name} (${pkg.code})` }));
                        }
                        const now = new Date();
                        const allowedIds = new Set(
                          (parentAssignmentsQuery.data?.assignments ?? [])
                            .filter((a) => !a.effectiveTo || new Date(a.effectiveTo) > now)
                            .map((a) => a.packageId),
                        );
                        return allPkgs
                          .filter((pkg) => allowedIds.has(pkg.id))
                          .map((pkg) => ({ value: pkg.id, label: `${pkg.name} (${pkg.code})` }));
                      })(),
                    ]}
                  />
                  <Input
                    label={`Cost Price (${effectiveCurrency})`}
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 10.00"
                    required
                    value={wholesaleMinor}
                    onChange={(e) => setWholesaleMinor(e.target.value)}
                  />
                  <Input
                    label={`Selling Price (${effectiveCurrency})`}
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 15.00"
                    value={resellerRetailMinor}
                    onChange={(e) => setResellerRetailMinor(e.target.value)}
                  />
                  <Input label="End Date (optional)" type="date" value={rateEffectiveTo} onChange={(e) => setRateEffectiveTo(e.target.value)} />
                  <Input label="Note (optional)" value={rateReason} onChange={(e) => setRateReason(e.target.value)} placeholder="e.g. Special partner price" />
                </div>
                {(() => {
                  const ws = parseMoneyToMinor(wholesaleMinor);
                  const ret = parseMoneyToMinor(resellerRetailMinor);
                  if (!ws || !ret) return null;
                  const diff = bigIntOrZero(ret) - bigIntOrZero(ws);
                  return (
                    <div style={{ fontSize: 12, marginBottom: 8, color: diff >= 0n ? 'var(--isp-success)' : 'var(--isp-danger)' }}>
                      Estimated profit per sale: <strong>{formatMinor(diff, effectiveCurrency)}</strong>
                    </div>
                  );
                })()}
                <Button type="submit" size="sm">
                  Save Package Rate
                </Button>
              </form>
            ) : null}
          </Card>
        )) : null}
      </section>

      <section id="sec-wallet" className="isp-profile-section">
        <div className="isp-profile-section-head">
          <button type="button" onClick={() => toggleSec('wallet')} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}>
            <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.wallet ? '▾' : '▸'}</span>
            <h2 className="isp-profile-section-title">Wallet &amp; history</h2>
          </button>
        </div>
      {openSecs.wallet ? (walletQuery.isError ? (
          <ErrorState message="Could not load wallet." onRetry={() => void walletQuery.refetch()} />
        ) : walletQuery.isLoading || !walletQuery.data ? (
          <LoadingState />
        ) : (
          (() => {
            const w = walletQuery.data.wallet;
            const avail = bigIntOrZero(w.availableBalanceMinor);
            const pending = bigIntOrZero(w.pendingBalanceMinor);
            const held = bigIntOrZero(w.heldBalanceMinor);
            const iou = bigIntOrZero(w.iouBalanceMinor);
            const loan = bigIntOrZero(w.loanBalanceMinor);
            const canWithdrawAmt = iou > 0n ? 0n : avail > loan ? avail - loan : 0n;
            const filteredLines = (walletQuery.data.lines ?? []).filter(
              (l) => walletTypeFilter === 'ALL' || l.lineType === walletTypeFilter,
            );
            return (
              <div style={{ display: 'grid', gap: 14 }}>
                <div className="isp-grid">
                  <Card>
                    <div className="isp-detail-label">Ready to Use</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: 'var(--isp-success)' }}>
                      {formatMinor(avail, w.currency)}
                    </div>
                  </Card>
                  <Card>
                    <div className="isp-detail-label">Pending (2 hrs)</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                      {formatMinor(pending, w.currency)}
                    </div>
                  </Card>
                  <Card>
                    <div className="isp-detail-label">On Hold</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                      {formatMinor(held, w.currency)}
                    </div>
                  </Card>
                  <Card>
                    <div className="isp-detail-label">Owed Back</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: iou > 0n ? 'var(--isp-danger)' : undefined }}>
                      {formatMinor(iou, w.currency)}
                    </div>
                  </Card>
                  <Card>
                    <div className="isp-detail-label">Loan Balance</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: loan > 0n ? 'var(--isp-warning, #b45309)' : undefined }}>
                      {formatMinor(loan, w.currency)}
                    </div>
                  </Card>
                  <Card>
                    <div className="isp-detail-label">Can Withdraw</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                      {formatMinor(canWithdrawAmt, w.currency)}
                    </div>
                  </Card>
                </div>

                <Card>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ fontSize: 13, color: 'var(--isp-text-muted)' }}>
                      {p.tier === 'FRANCHISE'
                        ? 'Add cash or loans here, send money down to Dealers, or withdraw back to the company.'
                        : p.tier === 'DEALER'
                          ? 'Funded by your parent Franchise. Send money down to Sub-Dealers or return extra money up.'
                          : 'Funded by your parent Dealer. You can return extra money up when needed.'}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {p.tier === 'FRANCHISE' && canTopup ? (
                        <Button type="button" size="sm" onClick={() => setWalletAction('deposit')}>Add Cash</Button>
                      ) : null}
                      {p.tier === 'FRANCHISE' && canAdjust ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => { setCreditKind('LOAN'); setWalletAction('admin-credit'); }}>
                          Loan / Bonus
                        </Button>
                      ) : null}
                      {p.tier !== 'SUB_DEALER' && canAdjust ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => { setTransferToId(''); setWalletAction('transfer'); }}>
                          {p.tier === 'FRANCHISE' ? 'Send to Dealer' : 'Send to Sub-Dealer'}
                        </Button>
                      ) : null}
                      {canWithdraw ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('withdraw')}>
                          {p.tier === 'FRANCHISE' ? 'Withdraw' : 'Return to Parent'}
                        </Button>
                      ) : null}
                      {loan > 0n && canAdjust ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('repay-loan')}>
                          Repay Loan
                        </Button>
                      ) : null}
                      {canAdjust ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setWalletAction('hold')}>
                          Hold Money
                        </Button>
                      ) : null}
                      {held > 0n && canAdjust ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setWalletAction('release-hold')}>
                          Release Hold
                        </Button>
                      ) : null}
                      {pending > 0n && canAdjust ? (
                        <Button type="button" size="sm" variant="ghost" disabled={releasingPending} onClick={() => void handleReleasePending()}>
                          {releasingPending ? 'Releasing…' : 'Release Ready Commissions'}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </Card>

                <Card>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                    <h2 style={{ margin: 0, fontSize: 15 }}>Wallet History</h2>
                    <div style={{ minWidth: 220 }}>
                      <Select
                        label="Filter Activity"
                        value={walletTypeFilter}
                        onChange={(e) => setWalletTypeFilter(e.target.value)}
                        options={[
                          { value: 'ALL', label: 'All activity' },
                          ...Object.entries(WALLET_TX_META).map(([value, meta]) => ({
                            value,
                            label: meta.label,
                          })),
                        ]}
                      />
                    </div>
                  </div>
                  {filteredLines.length === 0 ? (
                    <EmptyState message="No wallet activity matches this filter." />
                  ) : (
                    <Table
                      rows={filteredLines}
                      columns={[
                        { key: 'time', header: 'Date', render: (l) => <span style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{new Date(l.createdAt).toLocaleString()}</span> },
                        {
                          key: 'type',
                          header: 'Activity',
                          render: (l) => {
                            const meta = WALLET_TX_META[l.lineType] ?? { label: l.lineType, tone: 'neutral' as const };
                            return <Badge tone={meta.tone}>{meta.label}</Badge>;
                          },
                        },
                        {
                          key: 'amt',
                          header: 'Amount',
                          render: (l) => {
                            const amt = bigIntOrZero(l.amountMinor);
                            const isNeg = amt < 0n;
                            return (
                              <strong style={{ color: isNeg ? 'var(--isp-danger)' : 'var(--isp-success)', whiteSpace: 'nowrap' }}>
                                {isNeg ? '' : '+'}
                                {formatMinor(amt, w.currency)}
                              </strong>
                            );
                          },
                        },
                        { key: 'desc', header: 'Note', render: (l) => l.description ?? '—' },
                      ]}
                    />
                  )}
                </Card>
              </div>
            );
          })()
        )) : null}
      </section>

      <section id="sec-controls" className="isp-profile-section">
        <div className="isp-profile-section-head">
          <button type="button" onClick={() => toggleSec('controls')} style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--isp-font)' }}>
            <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>{openSecs.controls ? '▾' : '▸'}</span>
            <h2 className="isp-profile-section-title">Permissions &amp; limits</h2>
          </button>
        </div>
      {openSecs.controls ? (controlsQuery.isError ? (
          <ErrorState message="Could not load partner permissions & limits." onRetry={() => void controlsQuery.refetch()} />
        ) : controlsQuery.isLoading ? (
          <LoadingState />
        ) : (
          <Card>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSavingControls(true);
                try {
                  const res = await api.put<{ data: { appliedCount: number } }>(`/partners/${id}/controls`, ctrlForm);
                  await qc.invalidateQueries({ queryKey: ['partners', 'controls', id] });
                  toast.push(
                    res.data.appliedCount > 1
                      ? `Saved and applied to ${res.data.appliedCount} partner(s).`
                      : 'Permissions & limits saved.',
                    'success',
                  );
                } catch (err) {
                  toast.push(err instanceof Error ? err.message : 'Could not save permissions & limits.', 'error');
                } finally {
                  setSavingControls(false);
                }
              }}
            >
              <div style={{ marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>Permissions &amp; Limits</h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--isp-text-muted)' }}>
                  Everything starts <strong>Off</strong>. Turn on only what this partner is allowed to use. When a limit is full, even the company owner cannot add more until the limit is raised.
                </p>
              </div>

              <div style={{ display: 'grid', gap: 16 }}>
                {/* Customers */}
                <div>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: 'var(--isp-text-muted)', textTransform: 'uppercase' }}>
                    Customers
                  </h3>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {(
                      [
                        ['allowCreateCustomer', 'Create Customer', 'Allow adding new customers under this partner.'],
                        ['allowEditCustomer', 'Edit Customer', 'Allow editing customer details.'],
                        ['allowDeleteCustomer', 'Delete Customer', 'Show Delete button for empty/closed customers.'],
                        ['allowCustomExpiry', 'Custom Expiry Date & Time', 'Allow picking an exact expiry date & time when activating.'],
                        ['allowConnectionStatus', 'View Connection Status', 'Show connection status on customer service cards.'],
                      ] as const
                    ).map(([key, label, hint]) => {
                      const on = ctrlForm[key];
                      return (
                        <div
                          key={key}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 10,
                            padding: '8px 12px',
                            borderRadius: 8,
                            border: '1px solid var(--isp-border)',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>{label}</div>
                            <div style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>{hint}</div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!canUpdate}
                            variant={on ? 'primary' : 'secondary'}
                            onClick={() => setCtrlForm((prev) => ({ ...prev, [key]: !prev[key] }))}
                          >
                            {on ? 'On' : 'Off'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Packages */}
                <div>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: 'var(--isp-text-muted)', textTransform: 'uppercase' }}>
                    Packages &amp; Prices
                  </h3>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--isp-border)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 500 }}>Assign / Change Package</div>
                      <div style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>Show the + Add Service button on customer profiles.</div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!canUpdate}
                      variant={ctrlForm.allowSetPackage ? 'primary' : 'secondary'}
                      onClick={() => setCtrlForm((prev) => ({ ...prev, allowSetPackage: !prev.allowSetPackage }))}
                    >
                      {ctrlForm.allowSetPackage ? 'On' : 'Off'}
                    </Button>
                  </div>
                </div>

                {/* Downline (tier-aware) */}
                {p.tier !== 'SUB_DEALER' ? (
                  <div>
                    <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: 'var(--isp-text-muted)', textTransform: 'uppercase' }}>
                      Downline Partners
                    </h3>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {(p.tier === 'FRANCHISE'
                        ? ([
                            ['allowCreateDealer', 'Create Dealer', 'Allow adding Dealers under this Franchise.'],
                            ['allowDeleteDealer', 'Delete Dealer', 'Allow removing empty Dealers.'],
                          ] as const)
                        : ([
                            ['allowCreateSubDealer', 'Create Sub-Dealer', 'Allow adding Sub-Dealers under this Dealer.'],
                            ['allowDeleteSubDealer', 'Delete Sub-Dealer', 'Allow removing empty Sub-Dealers.'],
                          ] as const)
                      ).map(([key, label, hint]) => {
                        const on = ctrlForm[key];
                        return (
                          <div
                            key={key}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 12px',
                              borderRadius: 8,
                              border: '1px solid var(--isp-border)',
                            }}
                          >
                            <div>
                              <div style={{ fontSize: 14, fontWeight: 500 }}>{label}</div>
                              <div style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>{hint}</div>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              disabled={!canUpdate}
                              variant={on ? 'primary' : 'secondary'}
                              onClick={() => setCtrlForm((prev) => ({ ...prev, [key]: !prev[key] }))}
                            >
                              {on ? 'On' : 'Off'}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Real Limits (tier-aware) */}
                <div>
                  <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: 'var(--isp-text-muted)', textTransform: 'uppercase' }}>
                    Limits
                  </h3>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {(
                      [
                        ['limitCustomersEnabled', 'maxCustomers', 'Max Customers', controlsQuery.data?.usage.customers ?? 0],
                        ...(p.tier === 'FRANCHISE'
                          ? [['limitDealersEnabled', 'maxDealers', 'Max Dealers', controlsQuery.data?.usage.dealers ?? 0] as const]
                          : []),
                        ...(p.tier === 'DEALER'
                          ? [['limitSubDealersEnabled', 'maxSubDealers', 'Max Sub-Dealers', controlsQuery.data?.usage.subDealers ?? 0] as const]
                          : []),
                      ] as const
                    ).map(([toggleKey, maxKey, label, used]) => {
                      const enabled = ctrlForm[toggleKey];
                      const maxVal = ctrlForm[maxKey];
                      return (
                        <div
                          key={toggleKey}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 10,
                            padding: '10px 12px',
                            borderRadius: 8,
                            border: '1px solid var(--isp-border)',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>{label}</div>
                            <div style={{ fontSize: 12, color: 'var(--isp-text-muted)' }}>
                              Currently using: <strong>{used}</strong>
                              {enabled && typeof maxVal === 'number' ? ` / ${maxVal}` : ' (no limit)'}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Button
                              type="button"
                              size="sm"
                              disabled={!canUpdate}
                              variant={enabled ? 'primary' : 'secondary'}
                              onClick={() => setCtrlForm((prev) => ({ ...prev, [toggleKey]: !prev[toggleKey] }))}
                            >
                              {enabled ? 'On' : 'Off'}
                            </Button>
                            {enabled ? (
                              <input
                                type="number"
                                min={0}
                                disabled={!canUpdate}
                                placeholder="e.g. 100"
                                value={maxVal ?? ''}
                                onChange={(e) =>
                                  setCtrlForm((prev) => ({
                                    ...prev,
                                    [maxKey]: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                                  }))
                                }
                                style={{
                                  width: 110,
                                  padding: '6px 8px',
                                  borderRadius: 6,
                                  border: '1px solid var(--isp-border)',
                                }}
                              />
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {p.tier !== 'SUB_DEALER' ? (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--isp-primary)',
                      background: 'var(--isp-bg-subtle, rgba(0,0,0,0.02))',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Apply to Sub-Partners</div>
                      <div style={{ fontSize: 12, color: 'var(--isp-text-muted)' }}>
                        Copies these same switches and limits to all partners below this one when you save.
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!canUpdate}
                      variant={ctrlForm.applyToSubPartners ? 'primary' : 'secondary'}
                      onClick={() => setCtrlForm((prev) => ({ ...prev, applyToSubPartners: !prev.applyToSubPartners }))}
                    >
                      {ctrlForm.applyToSubPartners ? 'On' : 'Off'}
                    </Button>
                  </div>
                ) : null}
              </div>

              {canUpdate ? (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
                  <Button type="submit" disabled={savingControls}>
                    {savingControls ? 'Saving…' : 'Save Permissions & Limits'}
                  </Button>
                </div>
              ) : null}
            </form>
          </Card>
        )) : null}
      </section>

      <details id="sec-tax" className="isp-profile-collapse" open={openSecs.tax} onToggle={(e) => { const el = e.currentTarget; setOpenSecs((s) => (s.tax === el.open ? s : { ...s, tax: el.open })); }}>
        <summary>
          <span>Tax settings{p.hasTaxOverride ? ' (custom override)' : ''}</span>
          <span style={{ fontSize: 12, color: 'var(--isp-muted)', fontWeight: 500 }}>Click to expand</span>
        </summary>
      {taxQuery.isError ? (
          <ErrorState message="Could not load tax configuration." onRetry={() => void taxQuery.refetch()} />
        ) : taxQuery.isLoading || !taxQuery.data ? (
          <LoadingState />
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <Badge tone={taxQuery.data.taxMode === 'PARTNER_OVERRIDE' ? 'success' : 'neutral'}>
                Mode: {taxQuery.data.taxMode}
              </Badge>
              <Badge tone={taxQuery.data.usingOverride ? 'info' : 'neutral'}>
                {taxQuery.data.usingOverride ? 'Using partner override' : 'Inheriting tenant default'}
              </Badge>
            </div>
            {taxQuery.data.taxMode === 'TENANT_ONLY' ? (
              <div>
                <p style={{ marginTop: 0, color: 'var(--isp-muted)', fontSize: 13 }}>
                  Per-partner tax overrides are disabled for this ISP (controlled by the Platform Owner under C-29). All invoices for this partner inherit the ISP’s <strong>Settings → Tax</strong> configuration.
                </p>
                <div style={{ fontSize: 13 }}>
                  <div>Registration #: <strong>{taxQuery.data.tenantDefault.registrationNumber || '—'}</strong></div>
                  <div>Compound: <strong>{taxQuery.data.tenantDefault.compound ? 'Yes' : 'No'}</strong></div>
                  <div>Components: <strong>{(taxQuery.data.tenantDefault?.components ?? []).length}</strong></div>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSaveTaxOverride(e)}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                  <Input label="Partner Tax Registration / NTN #" value={taxReg} onChange={(e) => setTaxReg(e.target.value)} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16, paddingTop: 18, fontSize: 13 }}>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="checkbox" checked={taxExempt} onChange={(e) => setTaxExempt(e.target.checked)} />
                      Tax Exempt
                    </label>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="checkbox" checked={taxCompound} onChange={(e) => setTaxCompound(e.target.checked)} />
                      Compound
                    </label>
                  </div>
                </div>
                {taxComponents.map((c, idx) => (
                  <div key={c.id} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 8, marginBottom: 8, alignItems: 'end' }}>
                    <Input
                      label={idx === 0 ? 'Component Name' : ''}
                      value={c.name}
                      onChange={(e) =>
                        setTaxComponents((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                      }
                    />
                    <Input
                      label={idx === 0 ? 'Rate % (e.g. 15)' : ''}
                      type="number"
                      step="0.01"
                      value={String(c.rateBps / 100)}
                      onChange={(e) =>
                        setTaxComponents((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, rateBps: Math.round((Number(e.target.value) || 0) * 100) } : x)),
                        )
                      }
                    />
                    <Select
                      label={idx === 0 ? 'Mode' : ''}
                      value={c.mode}
                      onChange={(e) =>
                        setTaxComponents((prev) => prev.map((x, i) => (i === idx ? { ...x, mode: e.target.value as 'EXCLUSIVE' | 'INCLUSIVE' } : x)))
                      }
                      options={[
                        { value: 'EXCLUSIVE', label: 'Exclusive' },
                        { value: 'INCLUSIVE', label: 'Inclusive' },
                      ]}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => setTaxComponents((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setTaxComponents((prev) => [
                        ...prev,
                        {
                          id: `tax_${Date.now()}`,
                          name: 'GST',
                          rateBps: 1500,
                          mode: 'EXCLUSIVE',
                          priority: prev.length + 1,
                          roundingMode: 'HALF_UP',
                          appliesTo: ['RECURRING', 'ONE_TIME', 'FEE'],
                        },
                      ])
                    }
                  >
                    + Add Tax Component
                  </Button>
                  {canManageTax ? <Button type="submit" size="sm">Save Partner Tax Override</Button> : null}
                  {canManageTax && taxQuery.data.override ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        if (!window.confirm('Clear this partner’s tax override and inherit tenant default?')) return;
                        try {
                          await api.delete(`/partners/${id}/tax-config`);
                          await qc.invalidateQueries({ queryKey: ['partners', 'tax-config', id] });
                          await qc.invalidateQueries({ queryKey: ['partners', 'profile', id] });
                          toast.push('Reverted to tenant default tax config.', 'success');
                        } catch (err) {
                          toast.push(err instanceof Error ? err.message : 'Failed to clear override', 'error');
                        }
                      }}
                    >
                      Revert to Tenant Default
                    </Button>
                  ) : null}
                </div>
              </form>
            )}
          </Card>
        )}
      </details>

      {canReadAudit ? (
        <details id="sec-activity" className="isp-profile-collapse" open={openSecs.activity} onToggle={(e) => { const el = e.currentTarget; setOpenSecs((s) => (s.activity === el.open ? s : { ...s, activity: el.open })); }}>
          <summary>
            <span>Activity log</span>
            <span style={{ fontSize: 12, color: 'var(--isp-muted)', fontWeight: 500 }}>Click to expand</span>
          </summary>
          {auditQuery.isError ? (
            <ErrorState message="Could not load partner activity." onRetry={() => void auditQuery.refetch()} />
          ) : (
            <Table
              loading={auditQuery.isLoading}
              rows={auditQuery.data ?? []}
              emptyText="No activity recorded for this partner yet."
              columns={[
                { key: 'time', header: 'Date & time', render: (a) => new Date(a.createdAt).toLocaleString() },
                { key: 'actor', header: 'Who', render: (a) => <Badge tone="neutral">{a.actorType === 'PLATFORM_OWNER' ? 'Platform owner' : 'Staff'}</Badge> },
                { key: 'action', header: 'What happened', render: (a) => <strong>{a.action.replace(/[._]/g, ' ')}</strong> },
                { key: 'out', header: 'Result', render: (a) => <Badge tone={a.outcome === 'SUCCESS' ? 'success' : 'danger'}>{a.outcome === 'SUCCESS' ? 'Succeeded' : 'Blocked'}</Badge> },
              ]}
            />
          )}
        </details>
      ) : null}
        </div>
      </div>

      <PartnerFormModal
        open={editModalOpen}
        mode="edit"
        partner={p}
        parentOptionsSource={allPartnersQuery.data ?? []}
        currency={effectiveCurrency}
        canReadBranches={canReadBranches}
        canReadStaff={canReadStaff}
        onClose={() => setEditModalOpen(false)}
        onSaved={async () => {
          await qc.invalidateQueries({ queryKey: ['partners'] });
          await qc.invalidateQueries({ queryKey: ['audit', 'partner', id] });
        }}
      />

      {/* Create Downline Partner Modal */}
      <Modal open={childOpen} title={childTier ? `Add ${tierLabel(childTier)} under ${p.name}` : 'Add Downline'} onClose={() => setChildOpen(false)}>
        <form onSubmit={(e) => void handleCreateChild(e)}>
          <Input label="Name" required value={childName} onChange={(e) => setChildName(e.target.value)} />
          <Input label="Code" required placeholder={childTier === 'DEALER' ? 'DL-01' : 'SD-01'} value={childCode} onChange={(e) => setChildCode(e.target.value)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Input label="Contact Email" type="email" value={childEmail} onChange={(e) => setChildEmail(e.target.value)} />
            <Input label="Contact Phone" value={childPhone} onChange={(e) => setChildPhone(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setChildOpen(false)}>Cancel</Button>
            <Button type="submit">Create {childTier ? tierLabel(childTier) : ''}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={reassignOpen} title={`Reassign Parent — ${p.name}`} onClose={() => setReassignOpen(false)}>
        <form onSubmit={(e) => void handleReassign(e)}>
          <Select
            label="New Parent Partner"
            required
            value={reassignParentId}
            onChange={(e) => setReassignParentId(e.target.value)}
            options={[
              { value: '', label: `Select new ${p.tier === 'DEALER' ? 'Franchise' : 'Dealer'}…` },
              ...(allPartnersQuery.data ?? [])
                .filter((x) => x.id !== p.id && x.tier === (p.tier === 'DEALER' ? 'FRANCHISE' : 'DEALER'))
                .map((x) => ({ value: x.id, label: `${x.name} (${x.code})` })),
            ]}
          />
          <Input label="Reason (audited)" required value={reassignReason} onChange={(e) => setReassignReason(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setReassignOpen(false)}>Cancel</Button>
            <Button type="submit">Reassign</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editRate)} title={editRate ? `Edit Package Rate — ${editRate.packageName}` : ''} onClose={() => setEditRate(null)}>
        {editRate ? (
          <form onSubmit={(e) => void handleEditRateSubmit(e)}>
            <Input
              label={`Cost Price (${editRate.currency}) *`}
              type="text"
              inputMode="decimal"
              required
              value={editRate.wholesale}
              onChange={(e) => setEditRate((prev) => (prev ? { ...prev, wholesale: e.target.value } : prev))}
            />
            <Input
              label={`Selling Price (${editRate.currency})`}
              type="text"
              inputMode="decimal"
              placeholder="Optional"
              value={editRate.retail}
              onChange={(e) => setEditRate((prev) => (prev ? { ...prev, retail: e.target.value } : prev))}
            />
            {(() => {
              const ws = parseMoneyToMinor(editRate.wholesale);
              const ret = parseMoneyToMinor(editRate.retail);
              if (!ws || !ret) return null;
              const diff = bigIntOrZero(ret) - bigIntOrZero(ws);
              return (
                <div style={{ fontSize: 12, marginBottom: 10, color: diff >= 0n ? 'var(--isp-success)' : 'var(--isp-danger)' }}>
                  Estimated profit per sale: <strong>{formatMinor(diff, editRate.currency)}</strong>
                </div>
              );
            })()}
            <Input
              label="End Date (optional)"
              type="date"
              value={editRate.effectiveTo}
              onChange={(e) => setEditRate((prev) => (prev ? { ...prev, effectiveTo: e.target.value } : prev))}
            />
            <Input
              label="Note (optional)"
              value={editRate.reason}
              onChange={(e) => setEditRate((prev) => (prev ? { ...prev, reason: e.target.value } : prev))}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <Button type="button" variant="ghost" onClick={() => setEditRate(null)}>Cancel</Button>
              <Button type="submit" disabled={editRateBusy}>{editRateBusy ? 'Saving…' : 'Save Changes'}</Button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(walletAction)}
        title={
          walletAction === 'deposit'
            ? `Add Cash to ${p.name}`
            : walletAction === 'admin-credit'
              ? `Add Loan or Bonus — ${p.name}`
              : walletAction === 'transfer'
                ? `Send Money from ${p.name}`
                : walletAction === 'withdraw'
                  ? p.tier === 'FRANCHISE'
                    ? `Withdraw from ${p.name}`
                    : `Return Money to Parent`
                  : walletAction === 'hold'
                    ? `Hold Money — ${p.name}`
                    : walletAction === 'release-hold'
                      ? `Release Held Money — ${p.name}`
                      : `Repay Loan — ${p.name}`
        }
        onClose={() => setWalletAction(null)}
      >
        <form onSubmit={(e) => void handleWalletSubmit(e)}>
          {p.wallet ? (
            <div className="isp-info-box" style={{ marginBottom: 12 }}>
              Ready to Use: <strong>{formatMinor(p.wallet.availableBalanceMinor, effectiveCurrency)}</strong>
              {bigIntOrZero(p.wallet.loanBalanceMinor) > 0n ? (
                <>
                  {' '}· Loan: <strong>{formatMinor(p.wallet.loanBalanceMinor, effectiveCurrency)}</strong>
                </>
              ) : null}
              {bigIntOrZero(p.wallet.heldBalanceMinor) > 0n ? (
                <>
                  {' '}· On Hold: <strong>{formatMinor(p.wallet.heldBalanceMinor, effectiveCurrency)}</strong>
                </>
              ) : null}
            </div>
          ) : null}
          {walletAction === 'deposit' ? (
            <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--isp-text-muted)' }}>
              Cash is added right away. Any amount owed back is cleared first; loans are only repaid when you choose.
            </p>
          ) : walletAction === 'withdraw' && bigIntOrZero(p.wallet?.loanBalanceMinor) > 0n ? (
            <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--isp-text-muted)' }}>
              You can only withdraw extra money above the loan balance.
            </p>
          ) : walletAction === 'repay-loan' ? (
            <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--isp-text-muted)' }}>
              Uses Ready to Use money to pay back part or all of the loan balance.
            </p>
          ) : null}
          {walletAction === 'admin-credit' ? (
            <Select
              label="Type"
              value={creditKind}
              onChange={(e) => setCreditKind(e.target.value as 'PROMO' | 'LOAN')}
              options={[
                { value: 'LOAN', label: 'Loan (tagged, cannot withdraw below loan)' },
                { value: 'PROMO', label: 'Bonus Credit (free credit, no repayment)' },
              ]}
            />
          ) : null}
          {walletAction === 'transfer' ? (
            <Select
              label={`Send To (${p.tier === 'FRANCHISE' ? 'Dealer' : 'Sub-Dealer'})`}
              required
              value={transferToId}
              onChange={(e) => setTransferToId(e.target.value)}
              options={[
                { value: '', label: 'Select a partner…' },
                ...children.map((x) => ({ value: x.id, label: `${x.name} (${x.code})` })),
              ]}
            />
          ) : null}
          <Input
            label={`Amount (${effectiveCurrency})`}
            type="text"
            inputMode="decimal"
            placeholder="e.g. 100 or 50.25"
            required
            value={walletAmount}
            onChange={(e) => setWalletAmount(e.target.value)}
          />
          <Input label="Note (optional)" placeholder="e.g. Cash collected on Monday" value={walletDesc} onChange={(e) => setWalletDesc(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <Button type="button" variant="ghost" onClick={() => setWalletAction(null)}>Cancel</Button>
            <Button type="submit" disabled={walletBusy}>{walletBusy ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function PartnerAreasCard({
  partnerId,
  branchId,
  canEdit,
  canReadAreas,
}: {
  partnerId: string;
  branchId: string | null;
  canEdit: boolean;
  canReadAreas: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);

  const assignedQuery = useQuery({
    queryKey: ['partner', partnerId, 'areas'],
    queryFn: async () =>
      (
        await api.get<{
          data: {
            areaIds: string[];
            areas: Array<{ id: string; name: string; code: string; areaType: string; branchId: string | null }>;
          };
        }>(`/partners/${partnerId}/areas`)
      ).data,
  });

  const availableQuery = useQuery({
    queryKey: ['areas', 'for-partner', branchId ?? 'all'],
    enabled: canReadAreas && canEdit,
    queryFn: async () =>
      (
        await api.get<{
          data: Array<{ id: string; name: string; code: string; areaType: string; branchId: string | null }>;
        }>(branchId ? `/areas?branchId=${branchId}` : '/areas')
      ).data,
  });

  React.useEffect(() => {
    if (assignedQuery.data) {
      setDraft(assignedQuery.data.areaIds);
    }
  }, [assignedQuery.data]);

  async function handleSave() {
    setSaving(true);
    try {
      await api.put(`/partners/${partnerId}/areas`, { areaIds: draft });
      await qc.invalidateQueries({ queryKey: ['partner', partnerId, 'areas'] });
      await qc.invalidateQueries({ queryKey: ['areas'] });
      toast.push('Assigned areas saved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not save assigned areas.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const assignedAreas = assignedQuery.data?.areas ?? [];
  const availableAreas = availableQuery.data ?? [];

  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 15 }}>Assigned Service Areas ({assignedAreas.length})</h2>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--isp-muted)' }}>
            Each area can have one Franchise, one Dealer, and one Sub-Dealer in the same chain (never two partners at the same level).
          </p>
        </div>
        {canEdit && canReadAreas ? (
          <Button type="button" size="sm" loading={saving} onClick={() => void handleSave()}>
            Save areas
          </Button>
        ) : null}
      </div>

      {assignedAreas.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: canEdit && canReadAreas ? 12 : 0 }}>
          {assignedAreas.map((a) => (
            <Badge key={a.id} tone="success">
              {a.name} ({a.code})
            </Badge>
          ))}
        </div>
      ) : (
        <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--isp-muted)' }}>
          No service areas assigned yet.
        </p>
      )}

      {canEdit && canReadAreas && availableAreas.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 10, borderTop: '1px solid var(--isp-border)' }}>
          {availableAreas.map((a) => {
            const checked = draft.includes(a.id);
            return (
              <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setDraft((prev) => (checked ? prev.filter((id) => id !== a.id) : [...prev, a.id]))
                  }
                />
                {a.name} ({a.code})
              </label>
            );
          })}
        </div>
      ) : null}
    </Card>
  );
}

export default function PartnerProfilePage() {
  const params = useParams<{ id: string }>();
  return <AppShell>{(me) => <PartnerProfileContent id={params.id} perms={new Set(me.permissions)} />}</AppShell>;
}
