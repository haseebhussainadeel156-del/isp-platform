'use client';

import * as React from 'react';
import { Badge } from '@isp/ui';

export interface PermissionItem {
  code: string;
  family: string;
  label: string;
  assignable: boolean;
  reason: string | null;
}

const CATEGORY_META: Record<string, { title: string; desc: string; viewCode: string }> = {
  subscriber: {
    title: 'Customers',
    desc: 'See customers and manage their internet plans.',
    viewCode: 'subscriber.subscriber.read',
  },
  partner: {
    title: 'Partners & Wallets',
    desc: 'See Franchises, Dealers, Sub-Dealers, and their wallets.',
    viewCode: 'partner.partner.read',
  },
  catalog: {
    title: 'Packages & Prices',
    desc: 'See internet packages, policies, and prices.',
    viewCode: 'catalog.package.read',
  },
  billing: {
    title: 'Bills & Payments',
    desc: 'See bills, record payments, and confirm cash handovers.',
    viewCode: 'billing.invoice.read',
  },
  finance: {
    title: 'Reports & Accounts',
    desc: 'See financial reports and account entries.',
    viewCode: 'finance.report.read',
  },
  organization: {
    title: 'Branches & Areas',
    desc: 'See branches, areas, and departments.',
    viewCode: 'organization.branch.read',
  },
  identity: {
    title: 'Staff & Roles',
    desc: 'See staff logins, invite users, and manage permissions.',
    viewCode: 'identity.user.read',
  },
  system: {
    title: 'Settings & Logs',
    desc: 'See settings, uploaded files, and activity logs.',
    viewCode: 'system.settings.read',
  },
};

const CATEGORY_ORDER = ['subscriber', 'partner', 'catalog', 'billing', 'finance', 'organization', 'identity', 'system'];

/**
 * Category -> Sub-category permission picker.
 * - Starts from 0 permissions (nothing checked unless granted).
 * - Each category has a main "View" switch. When OFF, the page is hidden and all sub-actions are disabled/cleared.
 * - Turning ON only "View" gives read-only access. Check individual sub-actions to allow editing/actions.
 */
export function PermissionPicker({
  permissions,
  selected,
  onChange,
}: {
  permissions: PermissionItem[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);

  const groups = React.useMemo(() => {
    const byFamily = new Map<string, PermissionItem[]>();
    for (const p of permissions) {
      const list = byFamily.get(p.family) ?? [];
      list.push(p);
      byFamily.set(p.family, list);
    }
    const keys = Array.from(byFamily.keys()).sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b);
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    return keys.map((family) => {
      const items = byFamily.get(family) ?? [];
      const meta = CATEGORY_META[family] ?? {
        title: family.charAt(0).toUpperCase() + family.slice(1),
        desc: '',
        viewCode: items.find((i) => i.code.endsWith('.read'))?.code ?? items[0]?.code ?? '',
      };
      const viewItem = items.find((i) => i.code === meta.viewCode) ?? null;
      const actionItems = items.filter((i) => i.code !== viewItem?.code);
      return { family, meta, viewItem, actionItems };
    });
  }, [permissions]);

  function toggleView(viewCode: string, allCodesInGroup: string[]) {
    const next = new Set(selectedSet);
    if (next.has(viewCode)) {
      // Turning OFF main View clears every sub-action in this category
      for (const code of allCodesInGroup) next.delete(code);
    } else {
      next.add(viewCode);
    }
    onChange(Array.from(next));
  }

  function toggleAction(code: string, viewCode: string | null) {
    const next = new Set(selectedSet);
    if (next.has(code)) {
      next.delete(code);
    } else {
      if (viewCode) next.add(viewCode);
      next.add(code);
    }
    onChange(Array.from(next));
  }

  return (
    <div style={{ display: 'grid', gap: 10, maxHeight: 360, overflowY: 'auto', paddingRight: 4, marginBottom: 12 }}>
      {groups.map(({ family, meta, viewItem, actionItems }) => {
        const viewOn = viewItem ? selectedSet.has(viewItem.code) : true;
        const canToggleView = viewItem ? viewItem.assignable : false;
        const allCodes = [viewItem?.code, ...actionItems.map((a) => a.code)].filter(Boolean) as string[];
        const activeActionsCount = actionItems.filter((a) => selectedSet.has(a.code)).length;

        return (
          <div
            key={family}
            style={{
              border: `1px solid ${viewOn ? 'var(--isp-primary)' : 'var(--isp-border)'}`,
              borderRadius: 8,
              padding: 10,
              background: viewOn ? 'var(--isp-bg-subtle, rgba(0,0,0,0.02))' : 'transparent',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: canToggleView ? 'pointer' : 'not-allowed',
                  opacity: viewItem && !viewItem.assignable ? 0.5 : 1,
                }}
              >
                {viewItem ? (
                  <input
                    type="checkbox"
                    disabled={!canToggleView}
                    checked={viewOn}
                    onChange={() => toggleView(viewItem.code, allCodes)}
                  />
                ) : null}
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{meta.title}</div>
                  {meta.desc ? (
                    <div style={{ fontSize: 11, color: 'var(--isp-text-muted)' }}>{meta.desc}</div>
                  ) : null}
                </div>
              </label>
              <Badge tone={viewOn ? 'success' : 'neutral'}>
                {!viewOn ? 'Hidden' : activeActionsCount === 0 ? 'View only' : `View + ${activeActionsCount}`}
              </Badge>
            </div>

            {viewOn && actionItems.length > 0 ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))',
                  gap: 6,
                  marginTop: 10,
                  paddingTop: 8,
                  paddingLeft: 24,
                  borderTop: '1px solid var(--isp-border)',
                }}
              >
                {actionItems.map((item) => (
                  <label
                    key={item.code}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      opacity: item.assignable ? 1 : 0.45,
                      cursor: item.assignable ? 'pointer' : 'not-allowed',
                    }}
                    title={item.assignable ? item.label : 'You do not have this permission'}
                  >
                    <input
                      type="checkbox"
                      disabled={!item.assignable}
                      checked={selectedSet.has(item.code)}
                      onChange={() => toggleAction(item.code, viewItem?.code ?? null)}
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
