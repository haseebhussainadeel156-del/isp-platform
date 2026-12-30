'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { useTenantCurrency } from '@/lib/useTenantCurrency';
import { t } from '@/lib/i18n';

type SpeedUnit = 'KBPS' | 'MBPS' | 'GBPS';
type FeeMode = 'NONE' | 'FLAT' | 'PERCENT';

interface TaxFeeRuleRow {
  id: string;
  name: string;
  kind: 'TAX' | 'FEE';
  mode: 'FLAT' | 'PERCENT' | 'FORMULA';
  amountMinor?: number;
  rateBps?: number;
  formula?: string;
  taxable?: boolean;
  order: number;
}

interface PackageVersionRow {
  id: string;
  versionNumber: number;
  state: string;
  applyMode: string;
  billingCycleType: string;
  billingCycleDays: number | null;
  fixedExpiryDay: number | null;
  fixedExpiryMonth: number | null;
  graceDays: number;
  invoiceDescription: string | null;
  defaultBillingType: 'PREPAID' | 'POSTPAID';
  autoRenewDefault: boolean;
  autoPaymentDefault: boolean;
  pool: string | null;
  expirePool: string | null;
  allowSelfActivation: boolean;
  applyToResellers: boolean;
  durationValue: number;
  durationUnit: 'HOUR' | 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';
  fixedExpiryEnabled: boolean;
  fixedExpiryAccountingEnabled: boolean;
  fixedExpiryAccounting: 'DAILY' | 'HOURLY' | null;
  fixedExpiryTimeEnabled: boolean;
  fixedExpiryTime: string | null;
  addRemainingDays: boolean;
  downloadKbps: number;
  uploadKbps: number;
  burstDownloadKbps: number | null;
  burstUploadKbps: number | null;
  burstThresholdDownloadKbps: number | null;
  burstThresholdUploadKbps: number | null;
  burstTimeSeconds: number | null;
  priority: number;
  bandwidthAllocationEnabled: boolean;
  addRemainingVolumes: boolean;
  dataQuotaEnabled: boolean;
  dataQuotaMb: string | null;
  dataQuotaExceedAction: 'THROTTLE' | 'DISCONNECT' | 'REDIRECT' | 'NOTIFY_ONLY';
  fupDataEnabled: boolean;
  fupDataQuotaMb: string | null;
  fupDataDownloadKbps: number | null;
  fupDataUploadKbps: number | null;
  addRemainingSession: boolean;
  sessionQuotaEnabled: boolean;
  sessionTimeQuotaMinutes: number | null;
  sessionQuotaExceedAction: 'THROTTLE' | 'DISCONNECT' | 'REDIRECT' | 'NOTIFY_ONLY';
  sessionFupEnabled: boolean;
  sessionFupDownloadKbps: number | null;
  sessionFupUploadKbps: number | null;
  radiusPolicyVersionId: string | null;
  fupRadiusPolicyVersionId: string | null;
  currency: string;
  standardRetailMinor: string;
  baseCostMinor: string;
  installationFeeMinor: string;
  depositMinor: string;
  taxFeeRules: TaxFeeRuleRow[];
  changeNotes: string | null;
  snapshot: unknown;
  publishedAt: string | null;
}

interface PackageRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  serviceType: string;
  visibility: string;
  enabled: boolean;
  archivedAt: string | null;
  latestVersionNumber: number;
  publishedVersionId: string | null;
  versions: PackageVersionRow[];
}

interface PolicySummary {
  id: string;
  code: string;
  name: string;
  publishedVersionId: string | null;
  allocationRuleCount?: number;
  versions: Array<{
    id: string;
    versionNumber: number;
    state: string;
    spec: {
      downloadKbps: number;
      uploadKbps: number;
      ipv4Pool?: string | null;
      expiredFallbackProfile?: string | null;
      simultaneousSessions?: number | null;
    };
  }>;
}

function toKbps(val: string, unit: SpeedUnit): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (unit === 'GBPS') return Math.round(n * 1_000_000);
  if (unit === 'MBPS') return Math.round(n * 1000);
  return Math.round(n);
}

function fromKbps(kbps: number | null | undefined, unit: SpeedUnit): string {
  if (!kbps) return '';
  if (unit === 'GBPS') return String(kbps / 1_000_000);
  if (unit === 'MBPS') return String(kbps / 1000);
  return String(kbps);
}

function pickBestUnit(kbps: number): SpeedUnit {
  if (kbps >= 1_000_000 && kbps % 1_000_000 === 0) return 'GBPS';
  if (kbps >= 1000 && kbps % 1000 === 0) return 'MBPS';
  return 'KBPS';
}

function numOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function PackagesContent({
  canCreate,
  canUpdate,
  canArchive,
}: {
  canCreate: boolean;
  canUpdate: boolean;
  canArchive: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { currency } = useTenantCurrency();

  const [showArchived, setShowArchived] = React.useState(false);
  const [modalOpen, setModalOpen] = React.useState(false);
  const [metaModalPkg, setMetaModalPkg] = React.useState<PackageRow | null>(null);
  const [metaName, setMetaName] = React.useState('');
  const [metaDesc, setMetaDesc] = React.useState('');
  const [metaServiceType, setMetaServiceType] = React.useState('PPPOE');
  const [metaVisibility, setMetaVisibility] = React.useState('PUBLIC');
  const [metaEnabled, setMetaEnabled] = React.useState(true);
  const [editingDraft, setEditingDraft] = React.useState<{
    packageId: string;
    versionId: string;
    versionNumber: number;
  } | null>(null);
  const [selectedPkg, setSelectedPkg] = React.useState<PackageRow | null>(null);
  const [enabled, setEnabled] = React.useState(true);

  // 1. Basic & Policy
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [invoiceDescription, setInvoiceDescription] = React.useState('');
  const [serviceType, setServiceType] = React.useState('PPPOE');
  const [visibility, setVisibility] = React.useState('PUBLIC');
  const [defaultBillingType, setDefaultBillingType] = React.useState<'PREPAID' | 'POSTPAID'>('PREPAID');
  const [radiusPolicyVersionId, setRadiusPolicyVersionId] = React.useState('');
  const [fupRadiusPolicyVersionId, setFupRadiusPolicyVersionId] = React.useState('');
  const [changeNotes, setChangeNotes] = React.useState('');

  // 2. Price, Cost, Extra Fee & GST/VAT
  const [standardRetailMinor, setStandardRetailMinor] = React.useState('2500');
  const [baseCostMinor, setBaseCostMinor] = React.useState('1500');
  const [installationFeeMinor, setInstallationFeeMinor] = React.useState('0');
  const [depositMinor, setDepositMinor] = React.useState('0');
  const [extraFeeMode, setExtraFeeMode] = React.useState<FeeMode>('NONE');
  const [extraFeeValue, setExtraFeeValue] = React.useState('0');
  const [taxMode, setTaxMode] = React.useState<FeeMode>('NONE');
  const [taxValue, setTaxValue] = React.useState('0');
  const [taxFormula, setTaxFormula] = React.useState('');

  // 3. Automation & Rollout
  const [autoRenewDefault, setAutoRenewDefault] = React.useState(false);
  const [autoPaymentDefault, setAutoPaymentDefault] = React.useState(true);
  const [pool, setPool] = React.useState('');
  const [expirePool, setExpirePool] = React.useState('');
  const [allowSelfActivation, setAllowSelfActivation] = React.useState(false);
  const [applyMode, setApplyMode] = React.useState('NEW_PURCHASES_ONLY');
  const [applyToResellers, setApplyToResellers] = React.useState(false);

  // 4. Duration & Fixed Expiry
  const [billingCycleType, setBillingCycleType] = React.useState('CALENDAR_MONTH');
  const [durationValue, setDurationValue] = React.useState('1');
  const [durationUnit, setDurationUnit] = React.useState<'HOUR' | 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'>('MONTH');
  const [graceDays, setGraceDays] = React.useState('0');
  const [fixedExpiryEnabled, setFixedExpiryEnabled] = React.useState(false);
  const [fixedExpiryDay, setFixedExpiryDay] = React.useState('');
  const [fixedExpiryMonth, setFixedExpiryMonth] = React.useState('');
  const [fixedExpiryAccountingEnabled, setFixedExpiryAccountingEnabled] = React.useState(false);
  const [fixedExpiryAccounting, setFixedExpiryAccounting] = React.useState<'DAILY' | 'HOURLY'>('DAILY');
  const [fixedExpiryTimeEnabled, setFixedExpiryTimeEnabled] = React.useState(false);
  const [fixedExpiryTime, setFixedExpiryTime] = React.useState('12:00:00');
  const [addRemainingDays, setAddRemainingDays] = React.useState(false);

  // 5. Bandwidth & Dynamic Allocation
  const [speedUnit, setSpeedUnit] = React.useState<SpeedUnit>('MBPS');
  const [downloadVal, setDownloadVal] = React.useState('5');
  const [uploadVal, setUploadVal] = React.useState('5');
  const [burstDownVal, setBurstDownVal] = React.useState('');
  const [burstUpVal, setBurstUpVal] = React.useState('');
  const [burstTimeSec, setBurstTimeSec] = React.useState('');
  const [priority, setPriority] = React.useState('8');
  const [bandwidthAllocationEnabled, setBandwidthAllocationEnabled] = React.useState(false);

  // 6. Data Quota & FUP
  const [addRemainingVolumes, setAddRemainingVolumes] = React.useState(false);
  const [dataQuotaEnabled, setDataQuotaEnabled] = React.useState(false);
  const [dataQuotaGb, setDataQuotaGb] = React.useState('1024');
  const [dataQuotaExceedAction, setDataQuotaExceedAction] = React.useState<
    'THROTTLE' | 'DISCONNECT' | 'REDIRECT' | 'NOTIFY_ONLY'
  >('DISCONNECT');
  const [fupDataEnabled, setFupDataEnabled] = React.useState(false);
  const [fupDataQuotaGb, setFupDataQuotaGb] = React.useState('1024');
  const [fupDataDownMbps, setFupDataDownMbps] = React.useState('1');
  const [fupDataUpMbps, setFupDataUpMbps] = React.useState('1');

  // 7. Session Quota & FUP
  const [addRemainingSession, setAddRemainingSession] = React.useState(false);
  const [sessionQuotaEnabled, setSessionQuotaEnabled] = React.useState(false);
  const [sessionTimeMinutes, setSessionTimeMinutes] = React.useState('0');
  const [sessionQuotaExceedAction, setSessionQuotaExceedAction] = React.useState<
    'THROTTLE' | 'DISCONNECT' | 'REDIRECT' | 'NOTIFY_ONLY'
  >('DISCONNECT');
  const [sessionFupEnabled, setSessionFupEnabled] = React.useState(false);
  const [sessionFupDownMbps, setSessionFupDownMbps] = React.useState('1');
  const [sessionFupUpMbps, setSessionFupUpMbps] = React.useState('1');

  const query = useQuery({
    queryKey: ['packages', showArchived],
    queryFn: async () =>
      (await api.get<{ data: PackageRow[] }>('/packages', showArchived ? { includeArchived: 'true' } : undefined)).data,
  });

  const policiesQuery = useQuery({
    queryKey: ['policies'],
    queryFn: async () => (await api.get<{ data: PolicySummary[] }>('/policies')).data,
  });

  const publishedPolicyOptions = React.useMemo(() => {
    const out: Array<{
      versionId: string;
      label: string;
      policy: PolicySummary;
      spec: PolicySummary['versions'][number]['spec'];
    }> = [];
    for (const p of policiesQuery.data ?? []) {
      if (!p.publishedVersionId) continue;
      const pv = p.versions.find((v) => v.id === p.publishedVersionId);
      if (!pv) continue;
      out.push({
        versionId: pv.id,
        label: `${p.name} (v${pv.versionNumber}) — ${pv.spec.downloadKbps}/${pv.spec.uploadKbps} kbps`,
        policy: p,
        spec: pv.spec,
      });
    }
    return out;
  }, [policiesQuery.data]);

  const selectedPolicyInfo = publishedPolicyOptions.find((o) => o.versionId === radiusPolicyVersionId) ?? null;

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ['packages'] });
  }

  function resetForm() {
    setEditingDraft(null);
    setName('');
    setCode('');
    setDescription('');
    setInvoiceDescription('');
    setServiceType('PPPOE');
    setVisibility('PUBLIC');
    setEnabled(true);
    setDefaultBillingType('PREPAID');
    setRadiusPolicyVersionId('');
    setFupRadiusPolicyVersionId('');
    setChangeNotes('');
    setStandardRetailMinor('2500');
    setBaseCostMinor('1500');
    setInstallationFeeMinor('0');
    setDepositMinor('0');
    setExtraFeeMode('NONE');
    setExtraFeeValue('0');
    setTaxMode('NONE');
    setTaxValue('0');
    setTaxFormula('');
    setAutoRenewDefault(false);
    setAutoPaymentDefault(true);
    setPool('');
    setExpirePool('');
    setAllowSelfActivation(false);
    setApplyMode('NEW_PURCHASES_ONLY');
    setApplyToResellers(false);
    setBillingCycleType('CALENDAR_MONTH');
    setDurationValue('1');
    setDurationUnit('MONTH');
    setGraceDays('0');
    setFixedExpiryEnabled(false);
    setFixedExpiryDay('');
    setFixedExpiryMonth('');
    setFixedExpiryAccountingEnabled(false);
    setFixedExpiryAccounting('DAILY');
    setFixedExpiryTimeEnabled(false);
    setFixedExpiryTime('12:00:00');
    setAddRemainingDays(false);
    setSpeedUnit('MBPS');
    setDownloadVal('5');
    setUploadVal('5');
    setBurstDownVal('');
    setBurstUpVal('');
    setBurstTimeSec('');
    setPriority('8');
    setBandwidthAllocationEnabled(false);
    setAddRemainingVolumes(false);
    setDataQuotaEnabled(false);
    setDataQuotaGb('1024');
    setDataQuotaExceedAction('DISCONNECT');
    setFupDataEnabled(false);
    setFupDataQuotaGb('1024');
    setFupDataDownMbps('1');
    setFupDataUpMbps('1');
    setAddRemainingSession(false);
    setSessionQuotaEnabled(false);
    setSessionTimeMinutes('0');
    setSessionQuotaExceedAction('DISCONNECT');
    setSessionFupEnabled(false);
    setSessionFupDownMbps('1');
    setSessionFupUpMbps('1');
  }

  function openCreateModal() {
    resetForm();
    setModalOpen(true);
  }

  function openEditDraft(pkg: PackageRow, v: PackageVersionRow) {
    const unit = pickBestUnit(v.downloadKbps);
    setEditingDraft({ packageId: pkg.id, versionId: v.id, versionNumber: v.versionNumber });
    setName(pkg.name);
    setCode(pkg.code);
    setDescription(pkg.description ?? '');
    setInvoiceDescription(v.invoiceDescription ?? '');
    setServiceType(pkg.serviceType);
    setVisibility(pkg.visibility);
    setEnabled(pkg.enabled);
    setDefaultBillingType(v.defaultBillingType);
    setRadiusPolicyVersionId(v.radiusPolicyVersionId ?? '');
    setFupRadiusPolicyVersionId(v.fupRadiusPolicyVersionId ?? '');
    setChangeNotes(v.changeNotes ?? '');
    setStandardRetailMinor(v.standardRetailMinor);
    setBaseCostMinor(v.baseCostMinor);
    setInstallationFeeMinor(v.installationFeeMinor);
    setDepositMinor(v.depositMinor);

    const rules = Array.isArray(v.taxFeeRules) ? v.taxFeeRules : [];
    const feeRule = rules.find((r) => r.kind === 'FEE' && (r.mode === 'FLAT' || r.mode === 'PERCENT'));
    const taxRule = rules.find((r) => r.kind === 'TAX' && (r.mode === 'FLAT' || r.mode === 'PERCENT'));
    const formulaRule = rules.find((r) => r.mode === 'FORMULA');
    if (feeRule) {
      setExtraFeeMode(feeRule.mode === 'FLAT' ? 'FLAT' : 'PERCENT');
      setExtraFeeValue(feeRule.mode === 'FLAT' ? String(feeRule.amountMinor ?? 0) : String((feeRule.rateBps ?? 0) / 100));
    } else {
      setExtraFeeMode('NONE');
      setExtraFeeValue('0');
    }
    if (taxRule) {
      setTaxMode(taxRule.mode === 'FLAT' ? 'FLAT' : 'PERCENT');
      setTaxValue(taxRule.mode === 'FLAT' ? String(taxRule.amountMinor ?? 0) : String((taxRule.rateBps ?? 0) / 100));
    } else {
      setTaxMode('NONE');
      setTaxValue('0');
    }
    setTaxFormula(formulaRule?.formula ?? '');

    setAutoRenewDefault(v.autoRenewDefault);
    setAutoPaymentDefault(v.autoPaymentDefault);
    setPool(v.pool ?? '');
    setExpirePool(v.expirePool ?? '');
    setAllowSelfActivation(v.allowSelfActivation);
    setApplyMode(v.applyMode);
    setApplyToResellers(v.applyToResellers);
    setBillingCycleType(v.billingCycleType);
    setDurationValue(String(v.durationValue || 1));
    setDurationUnit(v.durationUnit || 'MONTH');
    setGraceDays(String(v.graceDays));
    setFixedExpiryEnabled(v.fixedExpiryEnabled);
    setFixedExpiryDay(v.fixedExpiryDay ? String(v.fixedExpiryDay) : '');
    setFixedExpiryMonth(v.fixedExpiryMonth ? String(v.fixedExpiryMonth) : '');
    setFixedExpiryAccountingEnabled(v.fixedExpiryAccountingEnabled);
    setFixedExpiryAccounting(v.fixedExpiryAccounting ?? 'DAILY');
    setFixedExpiryTimeEnabled(v.fixedExpiryTimeEnabled);
    setFixedExpiryTime(v.fixedExpiryTime ?? '12:00:00');
    setAddRemainingDays(v.addRemainingDays);
    setSpeedUnit(unit);
    setDownloadVal(fromKbps(v.downloadKbps, unit));
    setUploadVal(fromKbps(v.uploadKbps, unit));
    setBurstDownVal(fromKbps(v.burstDownloadKbps, unit));
    setBurstUpVal(fromKbps(v.burstUploadKbps, unit));
    setBurstTimeSec(v.burstTimeSeconds ? String(v.burstTimeSeconds) : '');
    setPriority(String(v.priority));
    setBandwidthAllocationEnabled(v.bandwidthAllocationEnabled);
    setAddRemainingVolumes(v.addRemainingVolumes);
    setDataQuotaEnabled(v.dataQuotaEnabled);
    setDataQuotaGb(v.dataQuotaMb ? String(Math.round(Number(v.dataQuotaMb) / 1024)) : '1024');
    setDataQuotaExceedAction(v.dataQuotaExceedAction);
    setFupDataEnabled(v.fupDataEnabled);
    setFupDataQuotaGb(v.fupDataQuotaMb ? String(Math.round(Number(v.fupDataQuotaMb) / 1024)) : '1024');
    setFupDataDownMbps(v.fupDataDownloadKbps ? String(v.fupDataDownloadKbps / 1000) : '1');
    setFupDataUpMbps(v.fupDataUploadKbps ? String(v.fupDataUploadKbps / 1000) : '1');
    setAddRemainingSession(v.addRemainingSession);
    setSessionQuotaEnabled(v.sessionQuotaEnabled);
    setSessionTimeMinutes(v.sessionTimeQuotaMinutes !== null ? String(v.sessionTimeQuotaMinutes) : '0');
    setSessionQuotaExceedAction(v.sessionQuotaExceedAction);
    setSessionFupEnabled(v.sessionFupEnabled);
    setSessionFupDownMbps(v.sessionFupDownloadKbps ? String(v.sessionFupDownloadKbps / 1000) : '1');
    setSessionFupUpMbps(v.sessionFupUploadKbps ? String(v.sessionFupUploadKbps / 1000) : '1');
    setModalOpen(true);
  }

  function buildTaxFeeRules(): TaxFeeRuleRow[] {
    const rules: TaxFeeRuleRow[] = [];
    if (extraFeeMode === 'FLAT') {
      rules.push({
        id: 'extra-fee-1',
        name: 'Extra Fee',
        kind: 'FEE',
        mode: 'FLAT',
        amountMinor: Math.max(0, Math.round(Number(extraFeeValue) || 0)),
        taxable: false,
        order: 1,
      });
    } else if (extraFeeMode === 'PERCENT') {
      rules.push({
        id: 'extra-fee-1',
        name: 'Extra Fee',
        kind: 'FEE',
        mode: 'PERCENT',
        rateBps: Math.max(0, Math.min(10000, Math.round((Number(extraFeeValue) || 0) * 100))),
        taxable: false,
        order: 1,
      });
    }
    if (taxMode === 'FLAT') {
      rules.push({
        id: 'gst-vat-1',
        name: 'GST/VAT',
        kind: 'TAX',
        mode: 'FLAT',
        amountMinor: Math.max(0, Math.round(Number(taxValue) || 0)),
        taxable: true,
        order: 2,
      });
    } else if (taxMode === 'PERCENT') {
      rules.push({
        id: 'gst-vat-1',
        name: 'GST/VAT',
        kind: 'TAX',
        mode: 'PERCENT',
        rateBps: Math.max(0, Math.min(10000, Math.round((Number(taxValue) || 0) * 100))),
        taxable: true,
        order: 2,
      });
    }
    if (taxFormula.trim()) {
      rules.push({
        id: 'tax-formula-1',
        name: 'Formula Tax',
        kind: 'TAX',
        mode: 'FORMULA',
        formula: taxFormula.trim(),
        taxable: true,
        order: 3,
      });
    }
    return rules;
  }

  function buildVersionPayload() {
    const downKbps = toKbps(downloadVal, speedUnit);
    const upKbps = toKbps(uploadVal, speedUnit);
    const billingDays =
      billingCycleType === 'FIXED_DAYS'
        ? durationUnit === 'WEEK'
          ? Number(durationValue) * 7
          : durationUnit === 'MONTH'
            ? Number(durationValue) * 30
            : Math.min(365, Math.max(1, Number(durationValue)))
        : null;
    return {
      applyMode,
      billingCycleType,
      billingCycleDays: billingDays,
      fixedExpiryEnabled,
      fixedExpiryDay: fixedExpiryEnabled ? numOrNull(fixedExpiryDay) : null,
      fixedExpiryMonth: fixedExpiryEnabled ? numOrNull(fixedExpiryMonth) : null,
      fixedExpiryAccountingEnabled,
      fixedExpiryAccounting: fixedExpiryAccountingEnabled ? fixedExpiryAccounting : null,
      fixedExpiryTimeEnabled,
      fixedExpiryTime: fixedExpiryTimeEnabled ? strOrNull(fixedExpiryTime) : null,
      durationValue: Math.max(1, Number(durationValue) || 1),
      durationUnit,
      graceDays: Math.max(0, Number(graceDays) || 0),
      addRemainingDays,
      invoiceDescription: strOrNull(invoiceDescription),
      defaultBillingType,
      autoRenewDefault,
      autoPaymentDefault,
      pool: strOrNull(pool),
      expirePool: strOrNull(expirePool),
      allowSelfActivation,
      applyToResellers,
      downloadKbps: downKbps,
      uploadKbps: upKbps || downKbps,
      burstDownloadKbps: burstDownVal.trim() ? toKbps(burstDownVal, speedUnit) : null,
      burstUploadKbps: burstUpVal.trim() ? toKbps(burstUpVal, speedUnit) : null,
      burstTimeSeconds: numOrNull(burstTimeSec),
      priority: Math.min(8, Math.max(1, Number(priority) || 8)),
      bandwidthAllocationEnabled,
      addRemainingVolumes,
      dataQuotaEnabled,
      dataQuotaMb: dataQuotaEnabled ? Math.max(0, Math.round((Number(dataQuotaGb) || 0) * 1024)) : null,
      dataQuotaExceedAction,
      quotaExhaustionBehavior: dataQuotaExceedAction,
      fupDataEnabled,
      fupDataQuotaMb: fupDataEnabled ? Math.max(0, Math.round((Number(fupDataQuotaGb) || 0) * 1024)) : null,
      fupDataDownloadKbps: fupDataEnabled ? Math.max(64, Math.round((Number(fupDataDownMbps) || 1) * 1000)) : null,
      fupDataUploadKbps: fupDataEnabled ? Math.max(64, Math.round((Number(fupDataUpMbps) || 1) * 1000)) : null,
      addRemainingSession,
      sessionQuotaEnabled,
      sessionTimeQuotaMinutes: sessionQuotaEnabled ? Math.max(0, Math.round(Number(sessionTimeMinutes) || 0)) : null,
      sessionQuotaExceedAction,
      sessionFupEnabled,
      sessionFupDownloadKbps: sessionFupEnabled ? Math.max(64, Math.round((Number(sessionFupDownMbps) || 1) * 1000)) : null,
      sessionFupUploadKbps: sessionFupEnabled ? Math.max(64, Math.round((Number(sessionFupUpMbps) || 1) * 1000)) : null,
      radiusPolicyVersionId: radiusPolicyVersionId || null,
      fupRadiusPolicyVersionId: fupRadiusPolicyVersionId || null,
      currency,
      standardRetailMinor: Math.max(0, Number(standardRetailMinor) || 0),
      baseCostMinor: Math.max(0, Number(baseCostMinor) || 0),
      installationFeeMinor: Math.max(0, Number(installationFeeMinor) || 0),
      depositMinor: Math.max(0, Number(depositMinor) || 0),
      taxFeeRules: buildTaxFeeRules(),
      changeNotes: strOrNull(changeNotes),
    };
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      const version = buildVersionPayload();
      if (editingDraft) {
        await api.patch(`/packages/${editingDraft.packageId}`, {
          name,
          description: strOrNull(description),
          serviceType,
          visibility,
          enabled,
        });
        await api.patch(`/packages/${editingDraft.packageId}/versions/${editingDraft.versionId}`, version);
        const updated = (await api.get<{ data: PackageRow }>(`/packages/${editingDraft.packageId}`)).data;
        setSelectedPkg(updated);
        toast.push(`Package and draft v${editingDraft.versionNumber} saved.`, 'success');
      } else {
        await api.post('/packages', {
          name,
          code,
          description: strOrNull(description),
          serviceType,
          visibility,
          enabled,
          version,
        });
        toast.push('Package created (draft v1).', 'success');
      }
      setModalOpen(false);
      resetForm();
      await refresh();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save package', 'error');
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

  async function handleCloneNewDraft(pkgId: string) {
    try {
      const newVer = (await api.post<{ data: PackageVersionRow }>(`/packages/${pkgId}/versions`, {})).data;
      await refresh();
      const updated = (await api.get<{ data: PackageRow }>(`/packages/${pkgId}`)).data;
      setSelectedPkg(updated);
      toast.push(`Draft v${newVer.versionNumber} created from latest version. Click Edit Draft to adjust fields.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Version creation failed', 'error');
    }
  }

  function openEditMeta(pkg: PackageRow) {
    setMetaModalPkg(pkg);
    setMetaName(pkg.name);
    setMetaDesc(pkg.description ?? '');
    setMetaServiceType(pkg.serviceType);
    setMetaVisibility(pkg.visibility);
    setMetaEnabled(pkg.enabled);
  }

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!metaModalPkg) return;
    try {
      await api.patch(`/packages/${metaModalPkg.id}`, {
        name: metaName,
        description: strOrNull(metaDesc),
        serviceType: metaServiceType,
        visibility: metaVisibility,
        enabled: metaEnabled,
      });
      setMetaModalPkg(null);
      await refresh();
      if (selectedPkg?.id === metaModalPkg.id) {
        const updated = (await api.get<{ data: PackageRow }>(`/packages/${metaModalPkg.id}`)).data;
        setSelectedPkg(updated);
      }
      toast.push('Package updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function handleArchive(pkg: PackageRow) {
    if (!window.confirm(`Archive "${pkg.name}"? New sales will stop, while existing subscribers and invoices remain intact.`)) {
      return;
    }
    try {
      await api.post(`/packages/${pkg.id}/archive`);
      if (selectedPkg?.id === pkg.id) setSelectedPkg(null);
      await refresh();
      toast.push(`Package "${pkg.name}" archived.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Archive failed', 'error');
    }
  }

  async function handleRestore(pkg: PackageRow) {
    try {
      await api.post(`/packages/${pkg.id}/restore`);
      await refresh();
      toast.push(`Package "${pkg.name}" restored.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Restore failed', 'error');
    }
  }

  async function handleDelete(pkg: PackageRow) {
    if (!window.confirm(`Permanently delete draft package "${pkg.name}"? This cannot be undone.`)) {
      return;
    }
    try {
      await api.delete(`/packages/${pkg.id}`);
      if (selectedPkg?.id === pkg.id) setSelectedPkg(null);
      await refresh();
      toast.push(`Package "${pkg.name}" deleted.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const computedMargin = (Number(standardRetailMinor) || 0) - (Number(baseCostMinor) || 0);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>{t.packages.title}</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Show archived
          </label>
          {canCreate ? (
            <Button type="button" onClick={openCreateModal}>
              {t.packages.createPackage}
            </Button>
          ) : null}
        </div>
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
              header: 'Status',
              render: (p) =>
                p.archivedAt ? (
                  <Badge tone="danger">Archived</Badge>
                ) : !p.enabled ? (
                  <Badge tone="neutral">Disabled</Badge>
                ) : p.publishedVersionId ? (
                  <Badge tone="success">Published</Badge>
                ) : (
                  <Badge tone="warning">Draft only</Badge>
                ),
            },
            {
              key: 'actions',
              header: 'Actions',
              render: (p) => (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setSelectedPkg(p)}>
                    Versions
                  </Button>
                  {canUpdate && !p.archivedAt ? (
                    <Button type="button" size="sm" variant="secondary" onClick={() => openEditMeta(p)}>
                      Edit
                    </Button>
                  ) : null}
                  {canArchive && !p.archivedAt ? (
                    <>
                      <Button type="button" size="sm" variant="ghost" onClick={() => void handleArchive(p)}>
                        Archive
                      </Button>
                      {!p.publishedVersionId ? (
                        <Button type="button" size="sm" variant="danger" onClick={() => void handleDelete(p)}>
                          Delete
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                  {canArchive && p.archivedAt ? (
                    <Button type="button" size="sm" variant="secondary" onClick={() => void handleRestore(p)}>
                      Restore
                    </Button>
                  ) : null}
                </div>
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
              <div style={{ display: 'flex', gap: 6 }}>
                {canUpdate ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => void handleCloneNewDraft(selectedPkg.id)}>
                    New Draft Version
                  </Button>
                ) : null}
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedPkg(null)}>
                  Close
                </Button>
              </div>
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
                { key: 'rate', header: 'Speed', render: (v) => `${v.downloadKbps}/${v.uploadKbps} kbps` },
                { key: 'price', header: 'Retail (minor)', render: (v) => `${v.currency} ${v.standardRetailMinor}` },
                {
                  key: 'dur',
                  header: 'Duration / Type',
                  render: (v) => `${v.durationValue} ${v.durationUnit} · ${v.defaultBillingType}`,
                },
                {
                  key: 'quota',
                  header: 'Data / FUP',
                  render: (v) =>
                    v.dataQuotaEnabled && v.dataQuotaMb
                      ? `${Math.round(Number(v.dataQuotaMb) / 1024)} GB (${v.dataQuotaExceedAction})`
                      : 'Unlimited',
                },
                {
                  key: 'flags',
                  header: 'Auto',
                  render: (v) => (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {v.autoRenewDefault ? <Badge tone="info">Renew</Badge> : null}
                      {v.autoPaymentDefault ? <Badge tone="info">Pay</Badge> : null}
                      {v.addRemainingDays ? <Badge tone="success">+Days</Badge> : null}
                    </div>
                  ),
                },
                {
                  key: 'act',
                  header: '',
                  render: (v) =>
                    canUpdate && v.state === 'DRAFT' ? (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Button type="button" size="sm" variant="secondary" onClick={() => openEditDraft(selectedPkg, v)}>
                          Edit Draft
                        </Button>
                        <Button type="button" size="sm" onClick={() => void handlePublish(selectedPkg.id, v.id)}>
                          Publish
                        </Button>
                      </div>
                    ) : v.snapshot ? (
                      <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>Snapshot frozen</span>
                    ) : null,
                },
              ]}
            />
          </Card>
        </div>
      ) : null}

      <Modal
        open={modalOpen}
        wide
        title={
          editingDraft
            ? `Edit Draft v${editingDraft.versionNumber} — ${name}`
            : t.packages.createPackage
        }
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={(e) => void handleSave(e)}>
          {/* 1. Identity & Policy */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">1. Policy &amp; Package Details</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Select
                label="Policy (Published)"
                value={radiusPolicyVersionId}
                onChange={(e) => setRadiusPolicyVersionId(e.target.value)}
                options={[
                  { value: '', label: 'None (attach later)' },
                  ...publishedPolicyOptions.map((o) => ({ value: o.versionId, label: o.label })),
                ]}
              />
              <Select
                label="Billing Type *"
                value={defaultBillingType}
                onChange={(e) => setDefaultBillingType(e.target.value as 'PREPAID' | 'POSTPAID')}
                options={[
                  { value: 'PREPAID', label: 'Prepaid' },
                  { value: 'POSTPAID', label: 'Postpaid' },
                ]}
              />
              <Input label="Name *" required value={name} onChange={(e) => setName(e.target.value)} placeholder="5 Mbps" />
              <Input label="Code *" required disabled={Boolean(editingDraft)} value={code} onChange={(e) => setCode(e.target.value)} placeholder="HOME-5M" />
              <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="5 Mbps" />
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
                label="Visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value)}
                options={[
                  { value: 'PUBLIC', label: 'Public' },
                  { value: 'INTERNAL', label: 'Internal Only' },
                  { value: 'PARTNER_ONLY', label: 'Partner Only' },
                ]}
              />
              <Input label="Change Notes" value={changeNotes} onChange={(e) => setChangeNotes(e.target.value)} placeholder="Optional version notes" />
            </div>
            <div className="isp-field" style={{ marginBottom: selectedPolicyInfo ? 10 : 0 }}>
              <label className="isp-label">Invoice Description</label>
              <textarea
                className="isp-textarea"
                rows={2}
                value={invoiceDescription}
                onChange={(e) => setInvoiceDescription(e.target.value)}
                placeholder="Printed on customer invoices (optional)"
              />
            </div>
            {selectedPolicyInfo ? (
              <div className="isp-info-box" style={{ marginBottom: 0 }}>
                <strong>Linked Policy:</strong> {selectedPolicyInfo.policy.name} · Rate:{' '}
                <code>
                  {selectedPolicyInfo.spec.downloadKbps}/{selectedPolicyInfo.spec.uploadKbps} kbps
                </code>{' '}
                · Time Allocation Rules: <strong>{selectedPolicyInfo.policy.allocationRuleCount ?? 0}</strong>
              </div>
            ) : null}
          </div>

          {/* 2. Price, Cost, Extra Fee & GST/VAT */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">
              <span>2. Price, Margin, Extra Fee &amp; GST/VAT</span>
              <Badge tone="info">{currency}</Badge>
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              <Input label="Price (Retail minor) *" type="number" required value={standardRetailMinor} onChange={(e) => setStandardRetailMinor(e.target.value)} />
              <Input label="Base Cost (minor) *" type="number" required value={baseCostMinor} onChange={(e) => setBaseCostMinor(e.target.value)} />
              <Input label="Installation Fee (minor)" type="number" value={installationFeeMinor} onChange={(e) => setInstallationFeeMinor(e.target.value)} />
              <Input label="Deposit (minor)" type="number" value={depositMinor} onChange={(e) => setDepositMinor(e.target.value)} />
            </div>
            <div className="isp-info-box">
              Computed Margin (Price − Base Cost): <strong>{currency} {computedMargin}</strong> (partner wholesale &amp;
              reseller margins are managed in Pricing / Partners).
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              <Select
                label="Extra Fee Mode"
                value={extraFeeMode}
                onChange={(e) => setExtraFeeMode(e.target.value as FeeMode)}
                options={[
                  { value: 'NONE', label: 'None' },
                  { value: 'PERCENT', label: 'Percentage (%)' },
                  { value: 'FLAT', label: 'Flat (minor)' },
                ]}
              />
              <Input label="Extra Fee Value" type="number" step="0.01" disabled={extraFeeMode === 'NONE'} value={extraFeeValue} onChange={(e) => setExtraFeeValue(e.target.value)} />
              <Select
                label="GST/VAT Mode"
                value={taxMode}
                onChange={(e) => setTaxMode(e.target.value as FeeMode)}
                options={[
                  { value: 'NONE', label: 'Use Tenant Tax Settings' },
                  { value: 'PERCENT', label: 'Percentage (%)' },
                  { value: 'FLAT', label: 'Flat (minor)' },
                ]}
              />
              <Input label="GST/VAT Value" type="number" step="0.01" disabled={taxMode === 'NONE'} value={taxValue} onChange={(e) => setTaxValue(e.target.value)} />
            </div>
            <Input
              label="Optional Advanced Tax Formula (allow-listed)"
              placeholder="subtotal * 0.15"
              value={taxFormula}
              onChange={(e) => setTaxFormula(e.target.value)}
              helperText="Allowed: subtotal, quantity, unit_price, discount, base, tax, fee, min/max/round/floor/ceil/abs"
            />
          </div>

          {/* 3. Automation & Rollout */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">3. Automation &amp; Rollout</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <label className="isp-toggle-row">
                <input type="checkbox" checked={autoRenewDefault} onChange={(e) => setAutoRenewDefault(e.target.checked)} />
                Auto Renew (default)
              </label>
              <label className="isp-toggle-row">
                <input type="checkbox" checked={autoPaymentDefault} onChange={(e) => setAutoPaymentDefault(e.target.checked)} />
                Auto Payment (default)
              </label>
              <label className="isp-toggle-row">
                <input type="checkbox" checked={allowSelfActivation} onChange={(e) => setAllowSelfActivation(e.target.checked)} />
                Allow Self Activation
              </label>
              <label className="isp-toggle-row">
                <input type="checkbox" checked={applyToResellers} onChange={(e) => setApplyToResellers(e.target.checked)} />
                Apply Settings to Resellers
              </label>
              <Select
                label="Apply To Users"
                value={applyMode}
                onChange={(e) => setApplyMode(e.target.value)}
                options={[
                  { value: 'NEW_PURCHASES_ONLY', label: 'New purchases only' },
                  { value: 'NEXT_RENEWAL', label: 'Existing users on next renewal' },
                  { value: 'IMMEDIATE_POLICY', label: 'Immediate policy update' },
                  { value: 'CONTROLLED_MIGRATION', label: 'Controlled migration' },
                ]}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 6 }}>
              <Input
                label="Pool (future Phase 4 networking)"
                value={pool}
                onChange={(e) => setPool(e.target.value)}
                placeholder="5MB"
              />
              <Input
                label="Expire Pool (future Phase 4 networking)"
                value={expirePool}
                onChange={(e) => setExpirePool(e.target.value)}
                placeholder="Expired"
              />
            </div>
          </div>

          {/* 4. Duration & Fixed Expiry */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">4. Duration &amp; Fixed Expiry</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              <Input label="Duration *" type="number" min={1} required value={durationValue} onChange={(e) => setDurationValue(e.target.value)} />
              <Select
                label="Unit *"
                value={durationUnit}
                onChange={(e) => setDurationUnit(e.target.value as 'HOUR' | 'DAY' | 'WEEK' | 'MONTH' | 'YEAR')}
                options={[
                  { value: 'HOUR', label: 'Hour' },
                  { value: 'DAY', label: 'Day' },
                  { value: 'WEEK', label: 'Week' },
                  { value: 'MONTH', label: 'Month' },
                  { value: 'YEAR', label: 'Year' },
                ]}
              />
              <Select
                label="Billing Cycle Rule"
                value={billingCycleType}
                onChange={(e) => setBillingCycleType(e.target.value)}
                options={[
                  { value: 'CALENDAR_MONTH', label: 'Calendar Month' },
                  { value: 'FIXED_DAYS', label: 'Fixed Days' },
                  { value: 'FIXED_DATE_EXPIRY', label: 'Fixed Date Expiry' },
                ]}
              />
              <Input label="Grace Days" type="number" min={0} max={90} value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
            </div>
            <label className="isp-toggle-row">
              <input type="checkbox" checked={fixedExpiryEnabled} onChange={(e) => setFixedExpiryEnabled(e.target.checked)} />
              Fixed Expiry Day
            </label>
            {fixedExpiryEnabled ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Input label="Expiry Day (1-31) *" type="number" min={1} max={31} required value={fixedExpiryDay} onChange={(e) => setFixedExpiryDay(e.target.value)} />
                <Input label="Expiry Month (optional, 1-12)" type="number" min={1} max={12} value={fixedExpiryMonth} onChange={(e) => setFixedExpiryMonth(e.target.value)} />
              </div>
            ) : null}

            <label className="isp-toggle-row">
              <input
                type="checkbox"
                checked={fixedExpiryAccountingEnabled}
                onChange={(e) => setFixedExpiryAccountingEnabled(e.target.checked)}
              />
              Fixed Expiry Accounting
            </label>
            {fixedExpiryAccountingEnabled ? (
              <div style={{ display: 'flex', gap: 18, marginBottom: 10, paddingLeft: 4 }}>
                <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                  <input
                    type="radio"
                    name="fixedExpiryAccounting"
                    checked={fixedExpiryAccounting === 'DAILY'}
                    onChange={() => setFixedExpiryAccounting('DAILY')}
                  />
                  Daily
                </label>
                <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                  <input
                    type="radio"
                    name="fixedExpiryAccounting"
                    checked={fixedExpiryAccounting === 'HOURLY'}
                    onChange={() => setFixedExpiryAccounting('HOURLY')}
                  />
                  Hourly
                </label>
              </div>
            ) : null}

            <label className="isp-toggle-row">
              <input
                type="checkbox"
                checked={fixedExpiryTimeEnabled}
                onChange={(e) => setFixedExpiryTimeEnabled(e.target.checked)}
              />
              Fixed Expiry Time (can be set without Fixed Expiry Day)
            </label>
            {fixedExpiryTimeEnabled ? (
              <div style={{ maxWidth: 240 }}>
                <Input
                  label="Expiry Time (HH:MM:SS) *"
                  required
                  value={fixedExpiryTime}
                  onChange={(e) => setFixedExpiryTime(e.target.value)}
                  placeholder="12:00:00"
                />
              </div>
            ) : null}
            <div className="isp-info-box">
              System will add leftover days from last activation to new expiration only if the user&apos;s last activated
              package is the same as the renewing package.
            </div>
            <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
              <input type="checkbox" checked={addRemainingDays} onChange={(e) => setAddRemainingDays(e.target.checked)} />
              Add Remaining Days
            </label>
          </div>

          {/* 5. Bandwidth & Dynamic Allocation */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">5. Bandwidth &amp; Time Allocation</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              <Input label="Download Speed *" type="number" step="0.1" required value={downloadVal} onChange={(e) => setDownloadVal(e.target.value)} />
              <Input label="Upload Speed *" type="number" step="0.1" required value={uploadVal} onChange={(e) => setUploadVal(e.target.value)} />
              <Select
                label="Speed Unit"
                value={speedUnit}
                onChange={(e) => setSpeedUnit(e.target.value as SpeedUnit)}
                options={[
                  { value: 'KBPS', label: 'Kbps' },
                  { value: 'MBPS', label: 'Mbps' },
                  { value: 'GBPS', label: 'Gbps' },
                ]}
              />
              <Input label="Priority (1-8)" type="number" min={1} max={8} value={priority} onChange={(e) => setPriority(e.target.value)} />
              <Input label="Burst Download" type="number" step="0.1" value={burstDownVal} onChange={(e) => setBurstDownVal(e.target.value)} />
              <Input label="Burst Upload" type="number" step="0.1" value={burstUpVal} onChange={(e) => setBurstUpVal(e.target.value)} />
              <Input label="Burst Time (sec)" type="number" value={burstTimeSec} onChange={(e) => setBurstTimeSec(e.target.value)} />
            </div>
            <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
              <input
                type="checkbox"
                checked={bandwidthAllocationEnabled}
                onChange={(e) => setBandwidthAllocationEnabled(e.target.checked)}
              />
              Bandwidth Allocation By Time (uses time/day rules configured on linked Policy)
            </label>
          </div>

          {/* 6. Data Quota & FUP */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">6. Data Quota &amp; FUP</h3>
            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 8 }}>
              <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                <input type="checkbox" checked={addRemainingVolumes} onChange={(e) => setAddRemainingVolumes(e.target.checked)} />
                Add Remaining Volumes
              </label>
              <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                <input type="checkbox" checked={dataQuotaEnabled} onChange={(e) => setDataQuotaEnabled(e.target.checked)} />
                Enable Data Quota
              </label>
              <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                <input type="checkbox" checked={fupDataEnabled} onChange={(e) => setFupDataEnabled(e.target.checked)} />
                Enable Data FUP Limit
              </label>
            </div>
            {dataQuotaEnabled ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Input label="Data Quota Volume (GB)" type="number" min={0} value={dataQuotaGb} onChange={(e) => setDataQuotaGb(e.target.value)} />
                <Select
                  label="Data Quota Exceed Action"
                  value={dataQuotaExceedAction}
                  onChange={(e) => setDataQuotaExceedAction(e.target.value as 'THROTTLE' | 'DISCONNECT' | 'REDIRECT' | 'NOTIFY_ONLY')}
                  options={[
                    { value: 'DISCONNECT', label: 'Disconnect' },
                    { value: 'THROTTLE', label: 'FUP Limit (Throttle)' },
                    { value: 'REDIRECT', label: 'Redirect' },
                    { value: 'NOTIFY_ONLY', label: 'Notify Only' },
                  ]}
                />
              </div>
            ) : null}
            {fupDataEnabled ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                <Input label="FUP Volume (GB)" type="number" min={0} value={fupDataQuotaGb} onChange={(e) => setFupDataQuotaGb(e.target.value)} />
                <Input label="FUP Down (Mbps)" type="number" step="0.1" value={fupDataDownMbps} onChange={(e) => setFupDataDownMbps(e.target.value)} />
                <Input label="FUP Up (Mbps)" type="number" step="0.1" value={fupDataUpMbps} onChange={(e) => setFupDataUpMbps(e.target.value)} />
                <Select
                  label="Optional FUP Policy"
                  value={fupRadiusPolicyVersionId}
                  onChange={(e) => setFupRadiusPolicyVersionId(e.target.value)}
                  options={[
                    { value: '', label: 'None' },
                    ...publishedPolicyOptions.map((o) => ({ value: o.versionId, label: o.label })),
                  ]}
                />
              </div>
            ) : null}
          </div>

          {/* 7. Session Quota & FUP */}
          <div className="isp-form-section">
            <h3 className="isp-form-section-title">7. Session Quota &amp; FUP</h3>
            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 8 }}>
              <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                <input type="checkbox" checked={addRemainingSession} onChange={(e) => setAddRemainingSession(e.target.checked)} />
                Add Remaining Session
              </label>
              <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                <input type="checkbox" checked={sessionQuotaEnabled} onChange={(e) => setSessionQuotaEnabled(e.target.checked)} />
                Enable Session Time Quota
              </label>
              <label className="isp-toggle-row" style={{ marginBottom: 0 }}>
                <input type="checkbox" checked={sessionFupEnabled} onChange={(e) => setSessionFupEnabled(e.target.checked)} />
                Enable Session FUP Limit
              </label>
            </div>
            {sessionQuotaEnabled ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Input label="Session Limit (minutes)" type="number" min={0} value={sessionTimeMinutes} onChange={(e) => setSessionTimeMinutes(e.target.value)} />
                <Select
                  label="Session Exceed Action"
                  value={sessionQuotaExceedAction}
                  onChange={(e) => setSessionQuotaExceedAction(e.target.value as 'THROTTLE' | 'DISCONNECT' | 'REDIRECT' | 'NOTIFY_ONLY')}
                  options={[
                    { value: 'DISCONNECT', label: 'Disconnect' },
                    { value: 'THROTTLE', label: 'FUP Limit (Throttle)' },
                    { value: 'REDIRECT', label: 'Redirect' },
                    { value: 'NOTIFY_ONLY', label: 'Notify Only' },
                  ]}
                />
              </div>
            ) : null}
            {sessionFupEnabled ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Input label="Session FUP Down (Mbps)" type="number" step="0.1" value={sessionFupDownMbps} onChange={(e) => setSessionFupDownMbps(e.target.value)} />
                <Input label="Session FUP Up (Mbps)" type="number" step="0.1" value={sessionFupUpMbps} onChange={(e) => setSessionFupUpMbps(e.target.value)} />
              </div>
            ) : null}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{editingDraft ? 'Save Draft' : t.common.create}</Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={Boolean(metaModalPkg)}
        title={`Edit Package — ${metaModalPkg?.name ?? ''}`}
        onClose={() => setMetaModalPkg(null)}
      >
        <form onSubmit={(e) => void handleSaveMeta(e)}>
          <div className="isp-info-box">
            This updates package details immediately. To change price, speed, expiry, or quota without affecting
            existing subscribers, open <strong>Versions</strong> and create a <strong>New Draft Version</strong>.
          </div>
          <Input label="Name *" required value={metaName} onChange={(e) => setMetaName(e.target.value)} />
          <Input label="Description" value={metaDesc} onChange={(e) => setMetaDesc(e.target.value)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Select
              label="Service Type"
              value={metaServiceType}
              onChange={(e) => setMetaServiceType(e.target.value)}
              options={[
                { value: 'PPPOE', label: 'PPPoE' },
                { value: 'HOTSPOT', label: 'Hotspot' },
                { value: 'FTTH', label: 'FTTH' },
                { value: 'STATIC_IP', label: 'Static IP' },
                { value: 'DHCP', label: 'DHCP' },
              ]}
            />
            <Select
              label="Visibility"
              value={metaVisibility}
              onChange={(e) => setMetaVisibility(e.target.value)}
              options={[
                { value: 'PUBLIC', label: 'Public' },
                { value: 'INTERNAL', label: 'Internal Only' },
                { value: 'PARTNER_ONLY', label: 'Partner Only' },
              ]}
            />
          </div>
          <label className="isp-toggle-row">
            <input type="checkbox" checked={metaEnabled} onChange={(e) => setMetaEnabled(e.target.checked)} />
            Package Enabled (available for new sales)
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setMetaModalPkg(null)}>
              {t.common.cancel}
            </Button>
            <Button type="submit">{t.common.save}</Button>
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
          canArchive={me.permissions.includes('catalog.package.archive')}
        />
      )}
    </AppShell>
  );
}
