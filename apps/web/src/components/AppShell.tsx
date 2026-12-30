'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ErrorState, LoadingState, useToast } from '@isp/ui';
import { api, fetchMe, type MePayload } from '@/lib/api';
import { t } from '@/lib/i18n';

export function AppShell({ children }: { children: (me: MePayload) => React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const toast = useToast();

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: fetchMe,
    retry: false,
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

  const navItems: Array<{ href: string; label: string; show: boolean }> = [
    { href: '/dashboard', label: t.nav.dashboard, show: true },
    { href: '/platform', label: t.nav.platform, show: me.context.isPlatformOwner },
    { href: '/branches', label: t.nav.branches, show: inTenant && perms.has('organization.branch.read') },
    { href: '/areas', label: t.nav.areas, show: inTenant && perms.has('organization.area.read') },
    { href: '/packages', label: t.nav.packages, show: inTenant && perms.has('catalog.package.read') },
    { href: '/policies', label: t.nav.policies, show: inTenant && perms.has('catalog.policy.read') },
    { href: '/pricing', label: t.nav.pricing, show: inTenant && perms.has('catalog.package.read') },
    { href: '/subscribers', label: t.nav.subscribers, show: inTenant && perms.has('subscriber.subscriber.read') },
    { href: '/search', label: t.nav.search, show: inTenant && perms.has('subscriber.subscriber.read') },
    { href: '/partners', label: t.nav.partners, show: inTenant && perms.has('partner.partner.read') },
    { href: '/billing', label: t.nav.billing, show: inTenant && perms.has('billing.invoice.read') },
    { href: '/payments', label: t.nav.payments, show: inTenant && perms.has('billing.payment.read') },
    { href: '/ledger', label: t.nav.ledger, show: inTenant && perms.has('finance.journal.read') },
    { href: '/bulk-jobs', label: t.nav.bulkJobs, show: inTenant && perms.has('subscriber.subscriber.read') },
    {
      href: '/imports',
      label: t.nav.imports,
      show: inTenant && (perms.has('subscriber.subscriber.import') || perms.has('subscriber.subscriber.export')),
    },
    { href: '/staff', label: t.nav.staff, show: inTenant && perms.has('identity.user.read') },
    { href: '/roles', label: t.nav.roles, show: inTenant && perms.has('identity.role.read') },
    { href: '/settings', label: t.nav.settings, show: inTenant && perms.has('system.settings.read') },
    { href: '/audit', label: t.nav.audit, show: inTenant && perms.has('system.audit.read') },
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

  return (
    <div className="isp-shell">
      <nav className="isp-sidebar" aria-label="Primary navigation">
        <div className="isp-brand">{t.appName}</div>
        {navItems
          .filter((item) => item.show)
          .map((item) => {
            const active =
              pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`));
            return (
              <Link key={item.href} href={item.href} className={`isp-nav-link${active ? ' isp-nav-link-active' : ''}`}>
                {item.label}
              </Link>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Badge tone={inTenant ? 'info' : 'warning'}>
              {inTenant ? (me.context.tenantSlug ?? 'Tenant') : 'Platform Scope'}
            </Badge>
            {me.context.branchId ? <Badge tone="neutral">Branch Scoped</Badge> : null}
            <span style={{ color: 'var(--isp-muted)', fontSize: 13 }}>{me.user.email}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void handleLogout()}>
            {t.common.signOut}
          </Button>
        </header>

        <main className="isp-content">{children(me)}</main>
      </div>
    </div>
  );
}
