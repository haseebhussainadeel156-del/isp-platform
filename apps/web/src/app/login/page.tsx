'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Input, useToast } from '@isp/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

export default function LoginPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();

  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [tenantSlug, setTenantSlug] = React.useState('');
  const [totp, setTotp] = React.useState('');
  const [recoveryCode, setRecoveryCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{ data: { isPlatformOwner?: boolean; context?: { isPlatformOwner?: boolean; tenantId?: string | null } } }>('/auth/login', {
        email,
        password,
        ...(tenantSlug.trim() ? { tenantSlug: tenantSlug.trim().toLowerCase() } : {}),
        ...(totp.trim() ? { totp: totp.trim() } : {}),
        ...(recoveryCode.trim() ? { recoveryCode: recoveryCode.trim() } : {}),
      });
      await qc.invalidateQueries();
      toast.push('Signed in.', 'success');
      const isPlatformOnly =
        (res.data?.isPlatformOwner || res.data?.context?.isPlatformOwner) && !res.data?.context?.tenantId;
      router.replace(isPlatformOnly ? '/platform' : '/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 420 }}>
        <Card>
          <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>{t.login.title}</h1>
          <p style={{ margin: '0 0 18px', color: 'var(--isp-muted)' }}>{t.login.subtitle}</p>
          <form onSubmit={(e) => void onSubmit(e)}>
            <Input
              label={t.login.email}
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              label={t.login.password}
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Input
              label={t.login.tenantSlug}
              placeholder="e.g. alpha-isp"
              value={tenantSlug}
              onChange={(e) => setTenantSlug(e.target.value)}
            />
            <Input
              label={t.login.totp}
              placeholder="123456"
              inputMode="numeric"
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
            />
            <Input
              label={t.login.recoveryCode}
              placeholder="XXXX-XXXX-XXXX"
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
            />
            {error ? (
              <p role="alert" style={{ color: 'var(--isp-danger)', margin: '0 0 12px', fontSize: 13 }}>
                {error}
              </p>
            ) : null}
            <Button type="submit" loading={loading} style={{ width: '100%' }}>
              {t.login.submit}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
