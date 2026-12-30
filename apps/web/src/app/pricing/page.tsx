'use client';

import * as React from 'react';
import { Button, Card, Input, Select, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { CURRENCY_OPTIONS, currencyDecimals } from '@/lib/constants';
import { t } from '@/lib/i18n';

function PricingContent() {
  const toast = useToast();
  const [monthlyRetail, setMonthlyRetail] = React.useState('2500');
  const [monthlyWholesale, setMonthlyWholesale] = React.useState('1800');
  const [days, setDays] = React.useState('13');
  const [currency, setCurrency] = React.useState('PKR');
  const [enforceStep, setEnforceStep] = React.useState('true');
  const [priceStep, setPriceStep] = React.useState('10');
  const [result, setResult] = React.useState<Record<string, unknown> | null>(null);

  async function handleCalc(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = (
        await api.post<{ data: Record<string, unknown> }>('/pricing/prorate', {
          monthlyRetailMinor: Number(monthlyRetail),
          monthlyWholesaleMinor: Number(monthlyWholesale),
          days: Number(days),
          currency,
          decimals: currencyDecimals(currency),
          enforceStep: enforceStep === 'true',
          priceStepMinor: Number(priceStep),
        })
      ).data;
      setResult(res);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Calculation failed', 'error');
    }
  }

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.pricing.title}</h1>
      <Card>
        <p style={{ marginTop: 0, color: 'var(--isp-muted)', fontSize: 13 }}>
          Fixed-30 proration calculator (C-18 / WS-CAL-006): <code>monthly × days ÷ 30</code>. Wallet deductions are
          always exact minor units; customer suggestions optionally round to step without dropping below wholesale.
        </p>
        <form onSubmit={(e) => void handleCalc(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            <Input
              label="Monthly Retail (minor)"
              type="number"
              required
              value={monthlyRetail}
              onChange={(e) => setMonthlyRetail(e.target.value)}
            />
            <Input
              label="Monthly Wholesale (minor)"
              type="number"
              required
              value={monthlyWholesale}
              onChange={(e) => setMonthlyWholesale(e.target.value)}
            />
            <Input label="Days (1–365)" type="number" required value={days} onChange={(e) => setDays(e.target.value)} />
            <Select
              label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              options={CURRENCY_OPTIONS.map((c) => ({ value: c.value, label: c.label }))}
            />
            <Select
              label="Enforce Step Rounding"
              value={enforceStep}
              onChange={(e) => setEnforceStep(e.target.value)}
              options={[
                { value: 'false', label: 'No (exact minor units)' },
                { value: 'true', label: 'Yes (step suggestion)' },
              ]}
            />
            <Input
              label="Price Step (minor)"
              type="number"
              required
              value={priceStep}
              onChange={(e) => setPriceStep(e.target.value)}
            />
          </div>
          <Button type="submit">Calculate Proration</Button>
        </form>
        {result ? (
          <pre style={{ fontSize: 12, background: 'var(--isp-bg)', padding: 12, borderRadius: 6, marginTop: 14 }}>
            {JSON.stringify(result, null, 2)}
          </pre>
        ) : null}
      </Card>
    </div>
  );
}

export default function PricingPage() {
  return <AppShell>{() => <PricingContent />}</AppShell>;
}
