'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Card, Input } from '@isp/ui';
import { api } from '@/lib/api';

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
      <Card>
        <h1 style={{ margin: '0 0 8px', fontSize: 20 }}>Invitation accepted</h1>
        <p>{done.message}</p>
        <p style={{ fontSize: 13, color: 'var(--isp-muted)' }}>
          Workspace slug: <strong>{done.tenantSlug}</strong>
          {done.mfaRequired ? ' — MFA enrollment is required after sign-in.' : ''}
        </p>
        <Link href="/login">
          <Button type="button">Go to sign in</Button>
        </Link>
      </Card>
    );
  }

  return (
    <Card>
      <h1 style={{ margin: '0 0 6px', fontSize: 20 }}>Accept invitation</h1>
      <p style={{ margin: '0 0 16px', color: 'var(--isp-muted)' }}>Set your password to activate your account.</p>
      <form onSubmit={(e) => void onSubmit(e)}>
        <Input label="Invitation token" required value={token} onChange={(e) => setToken(e.target.value)} />
        <Input label="Full name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
        <Input
          label="New password (min 10 characters)"
          type="password"
          required
          minLength={10}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? (
          <p role="alert" style={{ color: 'var(--isp-danger)', fontSize: 13 }}>
            {error}
          </p>
        ) : null}
        <Button type="submit" loading={loading} style={{ width: '100%' }}>
          Activate account
        </Button>
      </form>
    </Card>
  );
}

export default function AcceptInvitePage() {
  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 440 }}>
        <React.Suspense fallback={<Card>Loading…</Card>}>
          <AcceptInviteForm />
        </React.Suspense>
      </div>
    </main>
  );
}
