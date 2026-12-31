'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { PartnerFormModal, type PartnerFormData, type PartnerTier } from '@/components/PartnerFormModal';
import { api } from '@/lib/api';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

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
    wallet?: { currency: string; availableBalanceMinor: string; iouBalanceMinor: string } | null;
  }>;
  wallet: {
    id: string;
    currency: string;
    availableBalanceMinor: string;
    pendingBalanceMinor: string;
    heldBalanceMinor: string;
    iouBalanceMinor: string;
    iouCapMinor: string;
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
  const qc = useQueryClient();
  const toast = useToast();
  const { currency: tenantCurrency } = useTenantCurrency();
  const [tab, setTab] = React.useState('overview');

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
    enabled: tab === 'subscribers',
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; reference: string; displayName: string; phone: string; status: string; serviceCount: number }> }>(`/partners/${id}/subscribers`)).data,
  });
  const walletQuery = useQuery({
    queryKey: ['partners', 'wallet', id],
    enabled: tab === 'wallet',
    queryFn: async () =>
      (
        await api.get<{
          data: {
            wallet: { currency: string; availableBalanceMinor: string; pendingBalanceMinor: string; heldBalanceMinor: string; iouBalanceMinor: string; iouCapMinor: string };
            lines: Array<{ id: string; lineType: string; amountMinor: string; description: string | null; createdAt: string }>;
          };
        }>(`/partners/${id}/wallet`)
      ).data,
  });
  const assignmentsQuery = useQuery({
    queryKey: ['partners', 'assignments', id],
    enabled: tab === 'rates',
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
    enabled: tab === 'rates',
    queryFn: async () => (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/packages')).data,
  });
  const taxQuery = useQuery({
    queryKey: ['partners', 'tax-config', id],
    enabled: tab === 'tax',
    queryFn: async () => (await api.get<{ data: TaxConfigPayload }>(`/partners/${id}/tax-config`)).data,
  });
  const auditQuery = useQuery({
    queryKey: ['audit', 'partner', id],
    enabled: canReadAudit && tab === 'activity',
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

  // Wallet action modal
  const [walletAction, setWalletAction] = React.useState<'deposit' | 'admin-credit' | 'withdraw' | 'transfer' | null>(null);
  const [walletAmount, setWalletAmount] = React.useState('');
  const [walletDesc, setWalletDesc] = React.useState('');
  const [creditKind, setCreditKind] = React.useState<'PROMO' | 'LOAN'>('PROMO');
  const [transferToId, setTransferToId] = React.useState('');
  const [walletTypeFilter, setWalletTypeFilter] = React.useState('ALL');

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
    try {
      await api.post(`/partners/${id}/assignments`, {
        packageId: assignPkgId,
        wholesaleMinor: wholesaleMinor.trim(),
        resellerRetailMinor: resellerRetailMinor.trim() || null,
        currency: effectiveCurrency,
        effectiveTo: rateEffectiveTo.trim() ? new Date(`${rateEffectiveTo}T23:59:59.000Z`).toISOString() : null,
        reason: rateReason.trim() || null,
      });
      setWholesaleMinor('');
      setResellerRetailMinor('');
      setRateEffectiveTo('');
      setRateReason('');
      await qc.invalidateQueries({ queryKey: ['partners', 'assignments', id] });
      toast.push('Rate assignment saved (whole chain validated).', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Rate rejected', 'error');
    }
  }

  async function handleWalletSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!walletAction) return;
    const idempotencyKey = `${walletAction}:${id}:${Date.now()}`;
    try {
      const body: Record<string, unknown> = {
        amountMinor: walletAmount.trim(),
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
      toast.push('Wallet updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Wallet operation failed', 'error');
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

  return (
    <div>
      <div style={{ marginBottom: 10, fontSize: 13 }}>
        <Link href="/partners" style={{ color: 'var(--isp-primary)' }}>
          ← Back to Partners
        </Link>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: 22 }}>{p.name}</h1>
              <Badge tone="neutral">{p.code}</Badge>
              <Badge tone="info">{tierLabel(p.tier)}</Badge>
              <Badge tone={p.status === 'ACTIVE' ? 'success' : 'danger'}>{p.status}</Badge>
              <Badge tone="neutral">{effectiveCurrency}</Badge>
            </div>
            <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginTop: 6 }}>
              Parent:{' '}
              {p.parent ? (
                <Link href={`/partners/${p.parent.id}`} style={{ color: 'var(--isp-primary)' }}>
                  {p.parent.name} ({tierLabel(p.parent.tier)})
                </Link>
              ) : (
                'ISP Direct (top-level)'
              )}{' '}
              · Branch: <strong>{p.branch ? `${p.branch.name} (${p.branch.code})` : 'All'}</strong> · Downline:{' '}
              <strong>{children.length}</strong> · Subscribers: <strong>{subscriberCount}</strong>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {p.tier === 'FRANCHISE' && canTopup ? (
              <Button type="button" size="sm" onClick={() => setWalletAction('deposit')}>
                Deposit
              </Button>
            ) : null}
            {p.tier === 'FRANCHISE' && canAdjust ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('admin-credit')}>
                Credit
              </Button>
            ) : null}
            {p.tier !== 'SUB_DEALER' && canAdjust ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setTransferToId('');
                  setWalletAction('transfer');
                }}
              >
                {p.tier === 'FRANCHISE' ? 'Transfer to Dealer' : 'Transfer to Sub-Dealer'}
              </Button>
            ) : null}
            {canWithdraw ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('withdraw')}>
                {p.tier === 'FRANCHISE' ? 'Payout to ISP' : 'Return Up'}
              </Button>
            ) : null}
            {canUpdate ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => setEditModalOpen(true)}>
                Edit Partner
              </Button>
            ) : null}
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
                Reassign Parent
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      {/* Always-visible KPI Strip */}
      <div className="isp-grid" style={{ marginTop: 14 }}>
        <Card>
          <div className="isp-detail-label">Wallet Available</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
            {p.wallet ? `${p.wallet.currency} ${p.wallet.availableBalanceMinor}` : '—'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginTop: 2 }}>
            Pending (2h): {p.wallet?.pendingBalanceMinor ?? '0'} · Held: {p.wallet?.heldBalanceMinor ?? '0'}
          </div>
        </Card>
        <Card>
          <div className="isp-detail-label">IOU Balance</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: hasIou ? 'var(--isp-danger)' : undefined }}>
            {p.wallet ? `${p.wallet.currency} ${p.wallet.iouBalanceMinor}` : '0'}
          </div>
          <div style={{ fontSize: 12, color: hasIou ? 'var(--isp-danger)' : 'var(--isp-muted)', marginTop: 2 }}>
            {hasIou
              ? 'Withdrawals blocked until repaid'
              : `Cap: ${p.wallet?.iouCapMinor && p.wallet.iouCapMinor !== '0' ? p.wallet.iouCapMinor : 'Uncapped'}`}
          </div>
        </Card>
        {childTier ? (
          <Card>
            <div className="isp-detail-label">Direct {tierLabel(childTier)}s</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{children.length}</div>
            <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginTop: 2 }}>Downline partners</div>
          </Card>
        ) : null}
        <Card>
          <div className="isp-detail-label">Direct Subscribers</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{subscriberCount}</div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginTop: 2 }}>Assigned customers</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Active Package Rates</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{assignmentCount}</div>
          <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginTop: 2 }}>Assigned packages</div>
        </Card>
      </div>

      <div style={{ marginTop: 14 }}>
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'overview', label: 'Overview' },
            { id: 'downline', label: `Downline (${children.length})` },
            { id: 'subscribers', label: `Subscribers (${subscriberCount})` },
            { id: 'rates', label: 'Package Rates' },
            { id: 'wallet', label: 'Wallet' },
            { id: 'tax', label: `Tax Config${p.hasTaxOverride ? ' *' : ''}` },
            ...(canReadAudit ? [{ id: 'activity', label: 'Activity' }] : []),
          ]}
        />
      </div>

      {tab === 'overview' ? (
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
                <span className="isp-detail-label">Wallet Available</span>
                <span className="isp-detail-value">
                  {p.wallet ? `${p.wallet.currency} ${p.wallet.availableBalanceMinor}` : '—'}
                </span>
              </div>
              <div className="isp-detail-item">
                <span className="isp-detail-label">Wallet IOU Cap</span>
                <span className="isp-detail-value">
                  {p.wallet
                    ? p.wallet.iouCapMinor === '0'
                      ? 'Uncapped'
                      : `${p.wallet.currency} ${p.wallet.iouCapMinor}`
                    : '—'}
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
      ) : null}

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

      {tab === 'downline' ? (
        <div>
          {canCreate && childTier ? (
            <div style={{ marginBottom: 10 }}>
              <Button type="button" size="sm" onClick={() => setChildOpen(true)}>
                + Add {tierLabel(childTier)}
              </Button>
            </div>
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
                header: 'Wallet Available',
                render: (c) =>
                  c.wallet ? (
                    <strong>
                      {c.wallet.currency} {c.wallet.availableBalanceMinor}
                    </strong>
                  ) : (
                    '—'
                  ),
              },
              { key: 'status', header: 'Status', render: (c) => <Badge tone={c.status === 'ACTIVE' ? 'success' : 'danger'}>{c.status}</Badge> },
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
                      Transfer
                    </Button>
                  ) : null,
              },
            ]}
          />
        </div>
      ) : null}

      {tab === 'subscribers' ? (
        subsQuery.isError ? (
          <ErrorState message="Could not load assigned subscribers." onRetry={() => void subsQuery.refetch()} />
        ) : (
          <Table
            loading={subsQuery.isLoading}
            rows={subsQuery.data ?? []}
            emptyText="No subscribers assigned to this partner yet. Assign from Subscribers → New Subscriber or Subscriber 360° Edit."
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
              { key: 'services', header: 'Services', render: (s) => s.serviceCount },
              { key: 'status', header: 'Status', render: (s) => <Badge tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}>{s.status}</Badge> },
            ]}
          />
        )
      ) : null}

      {tab === 'rates' ? (
        assignmentsQuery.isError ? (
          <ErrorState message="Could not load rate assignments." onRetry={() => void assignmentsQuery.refetch()} />
        ) : (
          <Card>
            {assignmentsQuery.data ? (
              <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginBottom: 8 }}>
                Grandfathering policy: <strong>{assignmentsQuery.data.grandfatheringPolicy}</strong> · Currency:{' '}
                <Badge tone="info">{effectiveCurrency}</Badge>
              </div>
            ) : null}
            <Table
              rows={assignmentsQuery.data?.assignments ?? []}
              emptyText="No package rates assigned yet."
              columns={[
                { key: 'pkg', header: 'Package', render: (a) => `${a.packageName} (${a.packageCode})` },
                { key: 'ws', header: 'Wholesale (minor)', render: (a) => `${a.currency} ${a.wholesaleMinor}` },
                { key: 'ret', header: 'Reseller Retail', render: (a) => a.resellerRetailMinor ?? '—' },
                { key: 'eff', header: 'Effective', render: (a) => `${new Date(a.effectiveFrom).toLocaleDateString()}${a.effectiveTo ? ` → ${new Date(a.effectiveTo).toLocaleDateString()}` : ''}` },
                { key: 'reason', header: 'Reason', render: (a) => a.reason ?? '—' },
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
                      ...(packagesQuery.data ?? []).map((pkg) => ({ value: pkg.id, label: `${pkg.name} (${pkg.code})` })),
                    ]}
                  />
                  <Input label={`Wholesale (${effectiveCurrency} minor)`} type="number" required value={wholesaleMinor} onChange={(e) => setWholesaleMinor(e.target.value)} />
                  <Input label={`Reseller Retail (${effectiveCurrency} minor)`} type="number" value={resellerRetailMinor} onChange={(e) => setResellerRetailMinor(e.target.value)} />
                  <Input label="Effective Until (optional)" type="date" value={rateEffectiveTo} onChange={(e) => setRateEffectiveTo(e.target.value)} />
                  <Input label="Reason / Note" value={rateReason} onChange={(e) => setRateReason(e.target.value)} placeholder="Q1 partner rate" />
                </div>
                <Button type="submit" size="sm">
                  Save Rate Assignment
                </Button>
              </form>
            ) : null}
          </Card>
        )
      ) : null}

      {tab === 'wallet' ? (
        walletQuery.isError ? (
          <ErrorState message="Could not load wallet." onRetry={() => void walletQuery.refetch()} />
        ) : walletQuery.isLoading || !walletQuery.data ? (
          <LoadingState />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="isp-info-box" style={{ marginBottom: 0 }}>
              <strong>Strict Cascade:</strong>{' '}
              {p.tier === 'FRANCHISE'
                ? 'Franchises receive direct ISP deposits/credits, transfer downward to Dealers, and withdraw payouts back to the ISP.'
                : p.tier === 'DEALER'
                  ? 'Dealers are funded by their parent Franchise, transfer downward to Sub-Dealers, and withdraw upward to their Franchise.'
                  : 'Sub-Dealers are funded by their parent Dealer and withdraw upward to their Dealer.'}{' '}
              For ISP-wide accounting history, view <Link href="/ledger" style={{ fontWeight: 600 }}>Ledger Reports</Link>.
            </div>
            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                  <span>Available: <strong>{walletQuery.data.wallet.currency} {walletQuery.data.wallet.availableBalanceMinor}</strong></span>
                  <span>Pending (2h): <strong>{walletQuery.data.wallet.pendingBalanceMinor}</strong></span>
                  <span>Held: <strong>{walletQuery.data.wallet.heldBalanceMinor}</strong></span>
                  <span>IOU: <strong>{walletQuery.data.wallet.iouBalanceMinor}</strong></span>
                  <span>IOU Cap: <strong>{walletQuery.data.wallet.iouCapMinor === '0' ? 'Uncapped' : walletQuery.data.wallet.iouCapMinor}</strong></span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {p.tier === 'FRANCHISE' && canTopup ? <Button type="button" size="sm" onClick={() => setWalletAction('deposit')}>Deposit</Button> : null}
                  {p.tier === 'FRANCHISE' && canAdjust ? <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('admin-credit')}>Admin Credit</Button> : null}
                  {p.tier !== 'SUB_DEALER' && canAdjust ? <Button type="button" size="sm" variant="secondary" onClick={() => { setTransferToId(''); setWalletAction('transfer'); }}>{p.tier === 'FRANCHISE' ? 'Transfer to Dealer' : 'Transfer to Sub-Dealer'}</Button> : null}
                  {canWithdraw ? <Button type="button" size="sm" variant="secondary" onClick={() => setWalletAction('withdraw')}>{p.tier === 'FRANCHISE' ? 'Payout to ISP' : 'Return Up'}</Button> : null}
                </div>
              </div>
            </Card>
            <div style={{ maxWidth: 260 }}>
              <Select
                label="Filter Transactions"
                value={walletTypeFilter}
                onChange={(e) => setWalletTypeFilter(e.target.value)}
                options={[
                  { value: 'ALL', label: 'All Types' },
                  { value: 'DEPOSIT', label: 'Deposits' },
                  { value: 'TRANSFER', label: 'Transfers / Upward Returns' },
                  { value: 'ADJUSTMENT', label: 'Credits & Payouts' },
                  { value: 'ACTIVATION_DEBIT', label: 'Activation Debits' },
                  { value: 'MARGIN_PENDING', label: 'Margin Pending (2h)' },
                  { value: 'MARGIN_RELEASE', label: 'Margin Released' },
                  { value: 'REVERSAL', label: 'Reversals' },
                  { value: 'IOU_REPAYMENT', label: 'IOU Repayments' },
                ]}
              />
            </div>
            {(walletQuery.data.lines ?? []).filter((l) => walletTypeFilter === 'ALL' || l.lineType === walletTypeFilter).length === 0 ? (
              <EmptyState message="No wallet journal lines match this filter." />
            ) : (
              <Table
                rows={(walletQuery.data.lines ?? []).filter((l) => walletTypeFilter === 'ALL' || l.lineType === walletTypeFilter)}
                columns={[
                  { key: 'time', header: 'Date', render: (l) => new Date(l.createdAt).toLocaleString() },
                  { key: 'type', header: 'Type', render: (l) => <Badge tone="info">{l.lineType}</Badge> },
                  {
                    key: 'amt',
                    header: 'Amount (minor)',
                    render: (l) => (
                      <strong style={{ color: l.amountMinor.startsWith('-') ? 'var(--isp-danger)' : 'var(--isp-success)' }}>
                        {l.amountMinor}
                      </strong>
                    ),
                  },
                  { key: 'desc', header: 'Description', render: (l) => l.description ?? '—' },
                ]}
              />
            )}
          </div>
        )
      ) : null}

      {tab === 'tax' ? (
        taxQuery.isError ? (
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
        )
      ) : null}

      {tab === 'activity' && canReadAudit ? (
        auditQuery.isError ? (
          <ErrorState message="Could not load partner activity." onRetry={() => void auditQuery.refetch()} />
        ) : (
          <Table
            loading={auditQuery.isLoading}
            rows={auditQuery.data ?? []}
            emptyText="No audit activity recorded for this partner yet."
            columns={[
              { key: 'time', header: 'Time', render: (a) => new Date(a.createdAt).toLocaleString() },
              { key: 'actor', header: 'Actor', render: (a) => <Badge tone="neutral">{a.actorType}</Badge> },
              { key: 'action', header: 'Action', render: (a) => <strong>{a.action}</strong> },
              { key: 'out', header: 'Outcome', render: (a) => <Badge tone={a.outcome === 'SUCCESS' ? 'success' : 'danger'}>{a.outcome}</Badge> },
            ]}
          />
        )
      ) : null}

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

      <Modal open={Boolean(walletAction)} title={`Wallet — ${walletAction ?? ''} (${effectiveCurrency})`} onClose={() => setWalletAction(null)}>
        <form onSubmit={(e) => void handleWalletSubmit(e)}>
          <Input label={`Amount (${effectiveCurrency} minor units)`} type="number" required value={walletAmount} onChange={(e) => setWalletAmount(e.target.value)} />
          {walletAction === 'admin-credit' ? (
            <Select
              label="Credit Kind"
              value={creditKind}
              onChange={(e) => setCreditKind(e.target.value as 'PROMO' | 'LOAN')}
              options={[
                { value: 'PROMO', label: 'Promo (expense)' },
                { value: 'LOAN', label: 'Loan (receivable)' },
              ]}
            />
          ) : null}
          {walletAction === 'transfer' ? (
            <Select
              label={`Direct Child ${p.tier === 'FRANCHISE' ? 'Dealer' : 'Sub-Dealer'}`}
              required
              value={transferToId}
              onChange={(e) => setTransferToId(e.target.value)}
              options={[
                { value: '', label: 'Select direct child…' },
                ...children.map((x) => ({ value: x.id, label: `${x.name} (${x.code})` })),
              ]}
            />
          ) : null}
          <Input label="Description" value={walletDesc} onChange={(e) => setWalletDesc(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setWalletAction(null)}>Cancel</Button>
            <Button type="submit">Submit</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function PartnerProfilePage() {
  const params = useParams<{ id: string }>();
  return <AppShell>{(me) => <PartnerProfileContent id={params.id} perms={new Set(me.permissions)} />}</AppShell>;
}
