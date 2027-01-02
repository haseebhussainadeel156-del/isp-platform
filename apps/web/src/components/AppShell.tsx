'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ErrorState, Input, LoadingState, Modal, Select, useToast } from '@isp/ui';
import { api, fetchMe, type MePayload } from '@/lib/api';
import { t } from '@/lib/i18n';

interface NavItem {
  href: string;
  label: string;
  show: boolean;
  children?: Array<{ href: string; label: string }>;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

function BrandMark() {
  return (
    <span className="isp-brand-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2.5 8a5.5 5.5 0 0 1 11 0" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" />
        <path d="M5 10.2a3.3 3.3 0 0 1 6 0" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="8" cy="12.2" r="1.4" fill="#ffffff" />
      </svg>
    </span>
  );
}

export function AppShell({ children }: { children: (me: MePayload) => React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const toast = useToast();
  const [switcherOpen, setSwitcherOpen] = React.useState(false);
  const [switchTenantId, setSwitchTenantId] = React.useState('');
  const [switchReason, setSwitchReason] = React.useState('');
  const [partnersExpanded, setPartnersExpanded] = React.useState(false);
  const [topSearch, setTopSearch] = React.useState('');

  React.useEffect(() => {
    if (pathname === '/partners' || pathname.startsWith('/partners/')) {
      setPartnersExpanded(true);
    }
  }, [pathname]);

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: fetchMe,
    retry: false,
  });

  const switchTenantsQuery = useQuery({
    queryKey: ['platform', 'tenants', 'switcher'],
    enabled: Boolean(switcherOpen && meQuery.data?.context.isPlatformOwner),
    queryFn: async () =>
      (
        await api.get<{ data: Array<{ id: string; name: string; slug: string; status: string }> }>('/tenants', {
          status: 'ACTIVE',
          limit: 100,
        })
      ).data,
  });

  React.useEffect(() => {
    if (meQuery.isError) {
      router.replace('/login');
    }
  }, [meQuery.isError, router]);

  if (meQuery.isLoading) {
    return <LoadingState message={t.common.loading} />;
  }
  if (meQuery.isError || !meQuery.data) {
    return <ErrorState message="Redirecting to sign in…" />;
  }

  const me = meQuery.data;
  const perms = new Set(me.permissions);
  const inTenant = Boolean(me.context.tenantId);

  const sections: NavSection[] = [
    {
      title: 'Main',
      items: [
        { href: '/dashboard', label: t.nav.dashboard, show: true },
        { href: '/platform', label: t.nav.platform, show: me.context.isPlatformOwner },
      ],
    },
    {
      title: 'Customers & Plans',
      items: [
        { href: '/subscribers', label: 'Customers', show: inTenant && perms.has('subscriber.subscriber.read') },
        { href: '/packages', label: t.nav.packages, show: inTenant && perms.has('catalog.package.read') },
        { href: '/policies', label: t.nav.policies, show: inTenant && perms.has('catalog.policy.read') },
      ],
    },
    {
      title: 'Partners',
      items: [
        {
          href: '/partners',
          label: t.nav.partners,
          show: inTenant && perms.has('partner.partner.read'),
          children: [
            { href: '/partners/franchises', label: 'Franchises' },
            { href: '/partners/dealers', label: 'Dealers' },
            { href: '/partners/sub-dealers', label: 'Sub-Dealers' },
            { href: '/partners/tree', label: 'Partner Tree' },
          ],
        },
      ],
    },
    {
      title: 'Money',
      items: [
        { href: '/billing', label: 'Bills', show: inTenant && perms.has('billing.invoice.read') },
        { href: '/payments', label: t.nav.payments, show: inTenant && perms.has('billing.payment.read') },
        { href: '/inventory', label: 'Inventory', show: inTenant && (perms.has('inventory.stock.read') || perms.has('inventory.item.read')) },
        { href: '/ledger', label: 'Reports', show: inTenant && perms.has('finance.journal.read') },
      ],
    },
    {
      title: 'Admin',
      items: [
        { href: '/staff', label: t.nav.staff, show: inTenant && perms.has('identity.user.read') },
        { href: '/settings', label: t.nav.settings, show: inTenant && perms.has('system.settings.read') },
      ],
    },
  ];

  async function handleLogout() {
    try {
      await api.post('/auth/logout');
    } catch {
      // Clear local cache and redirect even if session already expired.
    } finally {
      qc.clear();
      router.replace('/login');
    }
  }

  async function handleExitTenant() {
    try {
      await api.post('/platform/exit-tenant');
      await qc.invalidateQueries();
      toast.push('Returned to platform console.', 'success');
      router.push('/platform');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to exit workspace', 'error');
    }
  }

  async function handleQuickSwitch(e: React.FormEvent) {
    e.preventDefault();
    if (!switchTenantId) return;
    try {
      await api.post('/platform/switch-tenant', { tenantId: switchTenantId, reason: switchReason.trim() });
      setSwitcherOpen(false);
      setSwitchTenantId('');
      setSwitchReason('');
      await qc.invalidateQueries();
      toast.push('Switched into tenant workspace (audited).', 'success');
      router.push('/dashboard');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Switch failed', 'error');
    }
  }

  return (
    <div className="isp-shell">
      <nav className="isp-sidebar" aria-label="Primary navigation">
        <div className="isp-brand">
          <BrandMark />
          <span>{t.appName}</span>
        </div>

        {sections.map((section) => {
          const visibleItems = section.items.filter((i) => i.show);
          if (visibleItems.length === 0) return null;
          return (
            <React.Fragment key={section.title}>
              <div className="isp-nav-section-label">{section.title}</div>
              {visibleItems.map((item) => {
                const active =
                  pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`));
                if (item.children && item.children.length > 0) {
                  const isOpen = partnersExpanded || active;
                  return (
                    <div key={item.href}>
                      <button
                        type="button"
                        className={`isp-nav-group-btn${active ? ' isp-nav-link-active' : ''}`}
                        aria-expanded={isOpen}
                        onClick={() => setPartnersExpanded((prev) => !prev)}
                      >
                        <span>{item.label}</span>
                        <span style={{ fontSize: 11, opacity: 0.85 }}>{isOpen ? '▾' : '▸'}</span>
                      </button>
                      {isOpen ? (
                        <div className="isp-nav-sublist">
                          {item.children.map((sub) => (
                            <Link
                              key={sub.href}
                              href={sub.href}
                              className={`isp-nav-sublink${pathname === sub.href ? ' isp-nav-sublink-active' : ''}`}
                            >
                              {sub.label}
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                }
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`isp-nav-link${active ? ' isp-nav-link-active' : ''}`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </React.Fragment>
          );
        })}
      </nav>

      <div className="isp-main">
        {me.context.isSwitchedPlatformContext ? (
          <div className="isp-banner" role="status">
            <span>
              <strong>{t.common.switchedBanner}</strong> ({me.context.tenantName ?? me.context.tenantId})
            </span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleExitTenant()}>
              {t.common.exitWorkspace}
            </Button>
          </div>
        ) : null}

        {me.pendingRelogin ? (
          <div className="isp-banner" role="status">
            <span>{t.common.reloginBanner}</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleLogout()}>
              {t.common.signOut}
            </Button>
          </div>
        ) : null}

        <header className="isp-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 auto' }}>
            <Badge tone={inTenant ? 'info' : 'warning'}>
              {inTenant ? (me.context.tenantSlug ?? 'Workspace') : 'Platform'}
            </Badge>
            {me.context.branchId ? <Badge tone="neutral">Branch</Badge> : null}
            {inTenant && perms.has('subscriber.subscriber.read') ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = topSearch.trim();
                  router.push(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
                }}
                style={{ flex: '0 1 280px', minWidth: 160 }}
              >
                <input
                  type="search"
                  aria-label="Search customers, packages, partners"
                  placeholder="Search…"
                  value={topSearch}
                  onChange={(e) => setTopSearch(e.target.value)}
                  className="isp-input"
                  style={{ padding: '6px 11px', fontSize: 13 }}
                />
              </form>
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <span
              style={{
                color: 'var(--isp-muted)',
                fontSize: 13,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {me.user.email}
            </span>
            {me.context.isPlatformOwner ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSwitchTenantId('');
                  setSwitchReason('');
                  setSwitcherOpen(true);
                }}
              >
                Switch ISP
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" onClick={() => void handleLogout()}>
              {t.common.signOut}
            </Button>
          </div>
        </header>

        <Modal open={switcherOpen} title="Switch ISP Workspace" onClose={() => setSwitcherOpen(false)}>
          <form onSubmit={(e) => void handleQuickSwitch(e)}>
            <Select
              label="Active ISP Workspace"
              required
              value={switchTenantId}
              onChange={(e) => setSwitchTenantId(e.target.value)}
              options={[
                { value: '', label: 'Select ISP…' },
                ...(switchTenantsQuery.data ?? []).map((tr) => ({
                  value: tr.id,
                  label: `${tr.name} (${tr.slug})`,
                })),
              ]}
            />
            <Input
              label="Reason (recorded in activity log)"
              required
              minLength={5}
              placeholder="Support verification"
              value={switchReason}
              onChange={(e) => setSwitchReason(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="secondary" onClick={() => setSwitcherOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button type="submit">Enter workspace</Button>
            </div>
          </form>
        </Modal>

        <main className="isp-content">{children(me)}</main>
      </div>
    </div>
  );
}
