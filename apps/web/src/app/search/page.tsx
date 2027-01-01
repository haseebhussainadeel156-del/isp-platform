'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Input, Select, Table, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface SearchResult {
  query: string;
  tookMs?: number;
  subscribers: Array<{ id: string; reference: string; displayName: string; phone: string; status: string }>;
  packages: Array<{ id: string; code: string; name: string; serviceType: string }>;
  partners: Array<{ id: string; code: string; name: string; tier: string }>;
  staff: Array<{ membershipId: string; name: string; email: string }>;
}

interface SavedViewRow {
  id: string;
  name: string;
  entityType: string;
  scope: string;
  filters: Record<string, unknown>;
}

function SearchContent() {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [q, setQ] = React.useState(initialQ);
  const [viewName, setViewName] = React.useState('');
  const [viewScope, setViewScope] = React.useState('PERSONAL');

  React.useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (q.trim()) params.set('q', q);
    else params.delete('q');
    const qs = params.toString();
    const target = qs ? `${pathname}?${qs}` : pathname;
    const current = searchParams.toString() ? `${pathname}?${searchParams.toString()}` : pathname;
    if (target !== current) router.replace(target, { scroll: false });
  }, [q, pathname, router, searchParams]);

  const searchQuery = useQuery({
    queryKey: ['global-search', q],
    enabled: q.trim().length >= 2,
    queryFn: async () => (await api.get<{ data: SearchResult }>('/search', { q })).data,
  });

  const viewsQuery = useQuery({
    queryKey: ['saved-views'],
    queryFn: async () => (await api.get<{ data: SavedViewRow[] }>('/saved-views')).data,
  });

  async function handleSaveView(e: React.FormEvent) {
    e.preventDefault();
    if (!viewName.trim()) return;
    try {
      await api.post('/saved-views', {
        entityType: 'SUBSCRIBERS',
        name: viewName.trim(),
        scope: viewScope,
        filters: { q },
      });
      setViewName('');
      await qc.invalidateQueries({ queryKey: ['saved-views'] });
      toast.push('Saved view created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to save view', 'error');
    }
  }

  const res = searchQuery.data;

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0 }}>Search</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
          Quickly find customers, packages, partners, and staff in one place.
        </p>
      </div>
      <Card>
        <Input
          label="Search customers, packages, partners, and staff"
          placeholder="Type at least 2 characters…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {res?.tookMs !== undefined ? (
          <div style={{ fontSize: 12, color: 'var(--isp-muted)', marginTop: 6 }}>
            Completed in {res.tookMs} ms
          </div>
        ) : null}
      </Card>

      {res ? (
        <div style={{ display: 'grid', gap: 14, marginTop: 14 }}>
          <Card>
            <h2 style={{ fontSize: 15, marginTop: 0 }}>Subscribers ({res.subscribers.length})</h2>
            <Table
              rows={res.subscribers}
              emptyText="No matching subscribers."
              columns={[
                {
                  key: 'ref',
                  header: 'Reference',
                  render: (s) => (
                    <Link href={`/subscribers/${s.id}`} style={{ color: 'var(--isp-primary)' }}>
                      {s.reference}
                    </Link>
                  ),
                },
                { key: 'name', header: 'Name', render: (s) => s.displayName },
                { key: 'phone', header: 'Phone', render: (s) => s.phone },
                { key: 'status', header: 'Status', render: (s) => <Badge tone="info">{s.status}</Badge> },
              ]}
            />
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
            <Card>
              <h2 style={{ fontSize: 15, marginTop: 0 }}>Packages ({res.packages.length})</h2>
              {res.packages.map((p) => (
                <div key={p.id} style={{ padding: '4px 0', fontSize: 13 }}>
                  <strong>{p.name}</strong> ({p.code})
                </div>
              ))}
            </Card>
            <Card>
              <h2 style={{ fontSize: 15, marginTop: 0 }}>Partners ({res.partners.length})</h2>
              {res.partners.map((p) => (
                <div key={p.id} style={{ padding: '4px 0', fontSize: 13 }}>
                  <strong>{p.name}</strong> · <Badge tone="info">{p.tier}</Badge>
                </div>
              ))}
            </Card>
            <Card>
              <h2 style={{ fontSize: 15, marginTop: 0 }}>Staff ({res.staff.length})</h2>
              {res.staff.map((s) => (
                <div key={s.membershipId} style={{ padding: '4px 0', fontSize: 13 }}>
                  <strong>{s.name}</strong> ({s.email})
                </div>
              ))}
            </Card>
          </div>
        </div>
      ) : null}

      <div style={{ marginTop: 16 }}>
        <Card>
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Saved Views</h2>
          <form onSubmit={(e) => void handleSaveView(e)} style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap', marginBottom: 12 }}>
            <Input label="View Name" value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder="Active VIP Fiber" />
            <Select
              label="Scope"
              value={viewScope}
              onChange={(e) => setViewScope(e.target.value)}
              options={[
                { value: 'PERSONAL', label: 'Personal only' },
                { value: 'SHARED_BRANCH', label: 'Shared with branch' },
                { value: 'SHARED_TENANT', label: 'Shared with tenant' },
              ]}
            />
            <Button type="submit" size="sm">
              Save Current Filter
            </Button>
          </form>
          <Table
            rows={viewsQuery.data ?? []}
            emptyText="No saved views yet."
            columns={[
              { key: 'name', header: 'Name', render: (v) => <strong>{v.name}</strong> },
              { key: 'scope', header: 'Scope', render: (v) => <Badge tone="info">{v.scope}</Badge> },
              {
                key: 'apply',
                header: '',
                render: (v) => (
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setQ(String((v.filters as { q?: string }).q ?? ''))}
                    >
                      Apply
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        if (!window.confirm(`Delete saved view "${v.name}"?`)) return;
                        try {
                          await api.delete(`/saved-views/${v.id}`);
                          await qc.invalidateQueries({ queryKey: ['saved-views'] });
                          toast.push('Saved view deleted.', 'success');
                        } catch (err) {
                          toast.push(err instanceof Error ? err.message : 'Delete failed', 'error');
                        }
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

export default function SearchPage() {
  return (
    <AppShell>
      {() => (
        <React.Suspense fallback={<div style={{ padding: 16 }}>Loading search…</div>}>
          <SearchContent />
        </React.Suspense>
      )}
    </AppShell>
  );
}
