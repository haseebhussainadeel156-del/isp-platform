'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Card, Input } from '@isp/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

function AcceptInviteForm() {
  const params = useSearchParams();
  const [token, setToken] = React.useState(params.get('token') ?? '');
  const [password, setPassword] = React.useState('');
  const [name, setName] = React.useState('');
  const [done, setDone] = React.useState<{ message: string; tenantSlug: string; mfaRequired?: boolean } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{ data: { message: string; tenantSlug: string; mfaRequired?: boolean } }>(
        '/auth/accept-invite',
        { token, password, ...(name.trim() ? { name: name.trim() } : {}) },
      );
      setDone(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation.');
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="isp-auth-card">
        <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>You are all set</h1>
        <p style={{ margin: '0 0 10px', color: 'var(--isp-muted)', fontSize: 13.5 }}>{done.message}</p>
        <p style={{ fontSize: 13, color: 'var(--isp-muted)', marginBottom: 18 }}>
          Workspace code: <strong style={{ color: 'var(--isp-text)' }}>{done.tenantSlug}</strong>
          {done.mfaRequired ? ' · 2-step verification will be requested after sign-in.' : ''}
        </p>
        <Link href="/login">
          <Button type="button" style={{ width: '100%' }}>Go to sign in</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="isp-auth-card">
      <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>Accept invitation</h1>
      <p style={{ margin: '0 0 20px', color: 'var(--isp-muted)', fontSize: 13.5 }}>
        Choose your password to activate your account.
      </p>
      <form onSubmit={(e) => void onSubmit(e)}>
        <Input label="Invitation code *" required value={token} onChange={(e) => setToken(e.target.value)} />
        <Input label="Full name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
        <Input
          label="New password (at least 10 characters) *"
          type="password"
          required
          minLength={10}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? (
          <p role="alert" style={{ color: 'var(--isp-danger)', fontSize: 13, fontWeight: 500 }}>
            {error}
          </p>
        ) : null}
        <Button type="submit" loading={loading} style={{ width: '100%' }}>
          Activate account
        </Button>
      </form>
    </div>
  );
}

export default function AcceptInvitePage() {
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
        <React.Suspense fallback={<Card>Loading…</Card>}>
          <AcceptInviteForm />
        </React.Suspense>
      </div>
    </main>
  );
}
