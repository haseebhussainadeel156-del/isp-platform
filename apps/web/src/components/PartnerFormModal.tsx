'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Input, Modal, Select, useToast } from '@isp/ui';
import { api } from '@/lib/api';
import { formatMinor, parseMoneyToMinor } from '@/lib/money';

export type PartnerTier = 'FRANCHISE' | 'DEALER' | 'SUB_DEALER';
export type PartnerStatus = 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';

export interface PartnerFormData {
  id: string;
  parentPartnerId: string | null;
  tier: PartnerTier;
  code: string;
  name: string;
  status: PartnerStatus;
  branchId: string | null;
  membershipId: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  secondaryPhone: string | null;
  companyName: string | null;
  ownerName: string | null;
  identityNumber: string | null;
  taxNumber: string | null;
  city: string | null;
  address: string | null;
  notes: string | null;
  wallet?: {
    currency: string;
    iouCapMinor?: string;
  } | null;
}

export interface PartnerParentOption {
  id: string;
  name: string;
  code: string;
  tier: PartnerTier;
}

function tierLabel(tier: string) {
  if (tier === 'FRANCHISE') return 'Franchise';
  if (tier === 'DEALER') return 'Dealer';
  if (tier === 'SUB_DEALER') return 'Sub-Dealer';
  return tier;
}

function strOrNull(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

export function PartnerFormModal({
  open,
  mode,
  initialTier = 'FRANCHISE',
  partner,
  parentOptionsSource,
  currency,
  canReadBranches,
  canReadStaff,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initialTier?: PartnerTier;
  partner?: PartnerFormData | null;
  parentOptionsSource: PartnerParentOption[];
  currency: string;
  canReadBranches: boolean;
  canReadStaff: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [saving, setSaving] = React.useState(false);

  const [tier, setTier] = React.useState<PartnerTier>(initialTier);
  const [parentPartnerId, setParentPartnerId] = React.useState('');
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [status, setStatus] = React.useState<PartnerStatus>('ACTIVE');
  const [companyName, setCompanyName] = React.useState('');
  const [ownerName, setOwnerName] = React.useState('');
  const [identityNumber, setIdentityNumber] = React.useState('');
  const [taxNumber, setTaxNumber] = React.useState('');
  const [contactEmail, setContactEmail] = React.useState('');
  const [contactPhone, setContactPhone] = React.useState('');
  const [secondaryPhone, setSecondaryPhone] = React.useState('');
  const [city, setCity] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [branchId, setBranchId] = React.useState('');
  const [membershipId, setMembershipId] = React.useState('');
  const [iouCapMinor, setIouCapMinor] = React.useState('0');
  const [notes, setNotes] = React.useState('');

  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-partner-modal'],
    enabled: open && canReadBranches,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string }> }>('/branches', { limit: 100 })).data,
  });

  const staffQuery = useQuery({
    queryKey: ['staff', 'for-partner-modal'],
    enabled: open && canReadStaff,
    queryFn: async () =>
      (
        await api.get<{
          data: Array<{
            membershipId: string;
            name: string;
            email: string;
            roleTemplateCode: string | null;
            reportsToMembershipId: string | null;
          }>;
        }>('/staff', {
          limit: 100,
        })
      ).data,
  });

  // ISP Owner accounts are root workspace owners, never partner staff.
  const assignableStaff = (staffQuery.data ?? []).filter(
    (s) => s.reportsToMembershipId !== null && s.roleTemplateCode !== 'isp_owner',
  );

  React.useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && partner) {
      setTier(partner.tier);
      setParentPartnerId(partner.parentPartnerId ?? '');
      setName(partner.name);
      setCode(partner.code);
      setStatus(partner.status);
      setCompanyName(partner.companyName ?? '');
      setOwnerName(partner.ownerName ?? '');
      setIdentityNumber(partner.identityNumber ?? '');
      setTaxNumber(partner.taxNumber ?? '');
      setContactEmail(partner.contactEmail ?? '');
      setContactPhone(partner.contactPhone ?? '');
      setSecondaryPhone(partner.secondaryPhone ?? '');
      setCity(partner.city ?? '');
      setAddress(partner.address ?? '');
      setBranchId(partner.branchId ?? '');
      setMembershipId(partner.membershipId ?? '');
      setIouCapMinor(
        partner.wallet?.iouCapMinor && partner.wallet.iouCapMinor !== '0'
          ? formatMinor(partner.wallet.iouCapMinor).replace(/,/g, '')
          : '0',
      );
      setNotes(partner.notes ?? '');
    } else {
      setTier(initialTier);
      setParentPartnerId('');
      setName('');
      setCode('');
      setStatus('ACTIVE');
      setCompanyName('');
      setOwnerName('');
      setIdentityNumber('');
      setTaxNumber('');
      setContactEmail('');
      setContactPhone('');
      setSecondaryPhone('');
      setCity('');
      setAddress('');
      setBranchId('');
      setMembershipId('');
      setIouCapMinor('0');
      setNotes('');
    }
  }, [open, mode, partner, initialTier]);

  const parentOptions =
    tier === 'DEALER'
      ? parentOptionsSource.filter((p) => p.tier === 'FRANCHISE')
      : tier === 'SUB_DEALER'
        ? parentOptionsSource.filter((p) => p.tier === 'DEALER')
        : [];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const capTrimmed = iouCapMinor.trim();
      let capMinor = '0';
      if (capTrimmed && capTrimmed !== '0') {
        const parsed = parseMoneyToMinor(capTrimmed);
        if (!parsed) {
          toast.push('Please enter a valid limit amount (for example 0 or 500.00).', 'error');
          setSaving(false);
          return;
        }
        capMinor = parsed;
      }
      const common = {
        name: name.trim(),
        status,
        companyName: strOrNull(companyName),
        ownerName: strOrNull(ownerName),
        identityNumber: strOrNull(identityNumber),
        taxNumber: strOrNull(taxNumber),
        contactEmail: strOrNull(contactEmail),
        contactPhone: strOrNull(contactPhone),
        secondaryPhone: strOrNull(secondaryPhone),
        city: strOrNull(city),
        address: strOrNull(address),
        notes: strOrNull(notes),
        ...(canReadBranches ? { branchId: branchId || null } : {}),
        ...(canReadStaff ? { membershipId: membershipId || null } : {}),
        iouCapMinor: capMinor,
      };

      if (mode === 'edit' && partner) {
        await api.patch(`/partners/${partner.id}`, common);
        toast.push(`${tierLabel(partner.tier)} updated.`, 'success');
      } else {
        await api.post('/partners', {
          ...common,
          code: code.trim(),
          tier,
          parentPartnerId: tier === 'FRANCHISE' ? null : parentPartnerId || null,
        });
        toast.push(`${tierLabel(tier)} created with wallet.`, 'success');
      }
      await onSaved();
      onClose();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save partner', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      wide
      title={mode === 'edit' && partner ? `Edit ${tierLabel(partner.tier)} — ${partner.name}` : `Create ${tierLabel(tier)}`}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)}>
        {/* 1. Identity & Hierarchy */}
        <div className="isp-form-section">
          <h3 className="isp-form-section-title">
            <span>1. Business Details</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <Badge tone="neutral">{tierLabel(tier)}</Badge>
              <Badge tone="info">{currency}</Badge>
            </span>
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
            <Select
              label="Status *"
              value={status}
              onChange={(e) => setStatus(e.target.value as PartnerStatus)}
              options={[
                { value: 'ACTIVE', label: 'Active' },
                { value: 'SUSPENDED', label: 'Paused' },
                { value: 'INACTIVE', label: 'Inactive' },
              ]}
            />
            {tier !== 'FRANCHISE' ? (
              <Select
                label={tier === 'DEALER' ? 'Parent Franchise *' : 'Parent Dealer *'}
                required={mode === 'create'}
                disabled={mode === 'edit'}
                value={parentPartnerId}
                onChange={(e) => setParentPartnerId(e.target.value)}
                options={[
                  { value: '', label: `Select ${tier === 'DEALER' ? 'franchise' : 'dealer'}…` },
                  ...parentOptions.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
                ]}
              />
            ) : null}
            <Input
              label="Partner Display Name *"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="North Star Networks"
            />
            <Input
              label="Code *"
              required
              disabled={mode === 'edit'}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={tier === 'FRANCHISE' ? 'FR-NORTH' : tier === 'DEALER' ? 'DL-01' : 'SD-01'}
            />
            <Input
              label="Legal / Company Name"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Registered business name"
            />
            <Input
              label="Owner / Contact Person"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="Full name"
            />
            <Input
              label="CNIC / National ID / Reg #"
              value={identityNumber}
              onChange={(e) => setIdentityNumber(e.target.value)}
              placeholder="Optional ID or registration number"
            />
            <Input
              label="Tax / NTN / GST #"
              value={taxNumber}
              onChange={(e) => setTaxNumber(e.target.value)}
              placeholder="Optional tax registration"
            />
          </div>
        </div>

        {/* 2. Contact & Location */}
        <div className="isp-form-section">
          <h3 className="isp-form-section-title">2. Contact &amp; Location</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
            <Input
              label="Contact Email"
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="partner@example.com"
            />
            <Input
              label="City"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Lahore / Karachi"
            />
            <Input
              label="Primary Phone"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="+92 300 0000000"
            />
            <Input
              label="Secondary / WhatsApp Phone"
              value={secondaryPhone}
              onChange={(e) => setSecondaryPhone(e.target.value)}
              placeholder="Optional backup number"
            />
          </div>
          <div className="isp-field" style={{ marginBottom: 0 }}>
            <label className="isp-label">Full Office / Street Address</label>
            <textarea
              className="isp-textarea"
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Office #, street, area, postal code"
            />
          </div>
        </div>

        {/* 3. Operations & Wallet Limits */}
        <div className="isp-form-section">
          <h3 className="isp-form-section-title">3. Operations &amp; Wallet Limits</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            {canReadBranches ? (
              <Select
                label="Assigned Branch"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                options={[
                  { value: '', label: '(All / HQ)' },
                  ...(branchesQuery.data ?? []).map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
                ]}
              />
            ) : (
              <div style={{ fontSize: 12, color: 'var(--isp-muted)', alignSelf: 'center' }}>
                Branch assignment requires branch read permission.
              </div>
            )}
            {canReadStaff ? (
              <Select
                label="Linked Staff Login"
                value={membershipId}
                onChange={(e) => setMembershipId(e.target.value)}
                options={[
                  { value: '', label: '(No linked staff login)' },
                  ...assignableStaff.map((s) => ({ value: s.membershipId, label: `${s.name} (${s.email})` })),
                ]}
              />
            ) : (
              <div style={{ fontSize: 12, color: 'var(--isp-muted)', alignSelf: 'center' }}>
                Staff link requires staff read permission.
              </div>
            )}
            <Input
              label={`Max Owed Back Limit (${currency})`}
              type="text"
              inputMode="decimal"
              placeholder="e.g. 0 or 500.00"
              value={iouCapMinor}
              onChange={(e) => setIouCapMinor(e.target.value)}
              helperText="0 = no limit"
            />
          </div>
        </div>

        {/* 4. Internal Notes */}
        <div className="isp-form-section">
          <h3 className="isp-form-section-title">4. Internal Notes</h3>
          <textarea
            className="isp-textarea"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Agreement summary, territory notes, escalation contacts…"
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {mode === 'edit' ? 'Save Changes' : `Create ${tierLabel(tier)}`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
