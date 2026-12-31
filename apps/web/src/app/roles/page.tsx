'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Card, ErrorState, LoadingState, Table, Tabs } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

interface TemplateItem {
  code: string;
  name: string;
  description: string;
  assignablePermissions: string[];
  clampedPermissions: string[];
}

interface PermissionItem {
  code: string;
  family: string;
  label: string;
  assignable: boolean;
  reason: string | null;
}

function RolesContent() {
  const [tab, setTab] = React.useState('templates');

  const templatesQuery = useQuery({
    queryKey: ['role-templates'],
    queryFn: async () => (await api.get<{ data: TemplateItem[] }>('/role-templates')).data,
  });

  const permsQuery = useQuery({
    queryKey: ['permissions'],
    queryFn: async () => (await api.get<{ data: PermissionItem[] }>('/permissions')).data,
  });

  return (
    <div>
      <h1 style={{ margin: '0 0 14px', fontSize: 22 }}>{t.roles.title}</h1>
      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: 'templates', label: t.roles.templatesTab },
          { id: 'catalog', label: t.roles.catalogTab },
        ]}
      />

      {tab === 'templates' ? (
        templatesQuery.isLoading ? (
          <LoadingState />
        ) : templatesQuery.isError ? (
          <ErrorState message="Could not load role templates." />
        ) : (
          <div className="isp-grid">
            {(templatesQuery.data ?? []).map((tpl) => (
              <Card key={tpl.code}>
                <h3 style={{ margin: '0 0 4px', fontSize: 15 }}>{tpl.name}</h3>
                <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--isp-muted)' }}>{tpl.description}</p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Badge tone="success">{tpl.assignablePermissions.length} assignable</Badge>
                  {tpl.clampedPermissions.length > 0 ? (
                    <Badge tone="warning">{tpl.clampedPermissions.length} clamped</Badge>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )
      ) : (
        <Table
          loading={permsQuery.isLoading}
          rows={(permsQuery.data ?? []).map((p) => ({ ...p, id: p.code }))}
          columns={[
            { key: 'family', header: 'Section', render: (p) => <Badge tone="neutral">{p.family}</Badge> },
            { key: 'label', header: 'What it allows', render: (p) => <strong>{p.label}</strong> },
            {
              key: 'ceiling',
              header: 'Can you give it?',
              render: (p) =>
                p.assignable ? <Badge tone="success">Yes</Badge> : <Badge tone="danger">Not available</Badge>,
            },
          ]}
        />
      )}
    </div>
  );
}

export default function RolesPage() {
  return <AppShell>{() => <RolesContent />}</AppShell>;
}
