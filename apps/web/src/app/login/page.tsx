'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, useToast } from '@isp/ui';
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
  const [showMore, setShowMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{
        data: { isPlatformOwner?: boolean; context?: { isPlatformOwner?: boolean; tenantId?: string | null } };
      }>('/auth/login', {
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
    <main className="isp-auth-stage">
      <div className="isp-auth-inner">
        <div className="isp-auth-brand">
          <span className="isp-brand-mark" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2.5 8a5.5 5.5 0 0 1 11 0" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M5 10.2a3.3 3.3 0 0 1 6 0" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" />
              <circle cx="8" cy="12.2" r="1.4" fill="#ffffff" />
            </svg>
          </span>
          <span>{t.appName}</span>
        </div>

        <div className="isp-auth-card">
          <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>{t.login.title}</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--isp-muted)', fontSize: 13.5 }}>{t.login.subtitle}</p>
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

            <button
              type="button"
              onClick={() => setShowMore((prev) => !prev)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--isp-primary)',
                fontSize: 12.5,
                fontWeight: 600,
                fontFamily: 'var(--isp-font)',
                padding: '0 0 12px',
                cursor: 'pointer',
              }}
            >
              {showMore ? 'Hide verification code fields' : 'Have a 2-step or recovery code?'}
            </button>

            {showMore ? (
              <>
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
              </>
            ) : null}

            {error ? (
              <p role="alert" style={{ color: 'var(--isp-danger)', margin: '0 0 12px', fontSize: 13, fontWeight: 500 }}>
                {error}
              </p>
            ) : null}
            <Button type="submit" loading={loading} style={{ width: '100%' }}>
              {t.login.submit}
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
