'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingState, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';

interface ProfileData {
  header: {
    id: string;
    reference: string;
    displayName: string;
    type: string;
    status: string;
    phone: string;
    email: string | null;
    ownerMembershipId: string | null;
    partnerRef: string | null;
    partner: { id: string; name: string; code: string; tier: string } | null;
    branch: { name: string; code: string } | null;
    area: { name: string; code: string } | null;
    serviceSummary: { total: number; active: number; suspended: number; pending: number };
    dueSummaryPlaceholder: { message: string; openDueMinor?: string };
    freshnessAt: string;
  };
  overview: Record<string, unknown>;
  services: Array<{
    id: string;
    username: string;
    connectionType: string;
    status: string;
    allowedCommands: string[];
    provisionStatus: string;
    currentPeriodEnd: string | null;
    agreedMonthlyMinor: string;
    currency: string;
    renewals: Array<{ id: string; periodKey: string; days: number; amountMinor: string; currency: string }>;
  }>;
  billing: {
    empty?: boolean;
    message: string;
    openDueMinor?: string;
    invoices?: Array<{ id: string; invoiceNumber: string; status: string; totalAmountMinor: string; currency: string; dueDate: string }>;
    payments?: Array<{ id: string; receiptNumber: string; method: string; amountMinor: string; currency: string; paymentDate: string }>;
  };
  usage: { message: string };
  tickets: { message: string };
  documents: Array<{ id: string; docType: string; label: string; verified: boolean; createdAt: string }>;
  notes: Array<{ id: string; body: string; createdAt: string }>;
  activity: Array<{ id: string; action: string; resourceType: string; outcome: string; createdAt: string }>;
}

function ProfileContent({ id, perms }: { id: string; perms: Set<string> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = React.useState('overview');
  const [noteBody, setNoteBody] = React.useState('');
  const [editOpen, setEditOpen] = React.useState(false);
  const [editName, setEditName] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editEmail, setEditEmail] = React.useState('');
  const [editPartnerRef, setEditPartnerRef] = React.useState('');
  const [editTaxExempt, setEditTaxExempt] = React.useState(false);

  const [activateTargetId, setActivateTargetId] = React.useState<string | null>(null);
  const [activateDays, setActivateDays] = React.useState('30');
  const [prorationPreview, setProrationPreview] = React.useState<{
    periodStart: string;
    periodEnd: string;
    currency: string;
    estimatedProratedMinor: string;
    estimatedWholesaleMinor?: string;
  } | null>(null);

  const query = useQuery({
    queryKey: ['subscribers', 'profile', id],
    queryFn: async () => (await api.get<{ data: ProfileData }>(`/subscribers/${id}`)).data,
  });
  const partnersQuery = useQuery({
    queryKey: ['partners', 'for-sub-edit'],
    enabled: editOpen,
    queryFn: async () =>
      (await api.get<{ data: Array<{ id: string; name: string; code: string; tier: string }> }>('/partners')).data,
  });

  if (query.isLoading) return <LoadingState message="Loading subscriber profile…" />;
  if (query.isError || !query.data) return <ErrorState message="Could not load subscriber profile." onRetry={() => void query.refetch()} />;

  const p = query.data;

  async function runServiceCommand(serviceId: string, command: string) {
    let reason = 'Triggered from 360 profile';
    if (command === 'SUSPEND' || command === 'TERMINATE') {
      if (!window.confirm(`${command === 'TERMINATE' ? 'Permanently terminate' : 'Suspend'} this service?`)) {
        return;
      }
      const entered = window.prompt(`Optional reason for ${command.toLowerCase()}:`, reason);
      if (entered !== null && entered.trim()) reason = entered.trim();
    }
    try {
      await api.post(`/subscribers/${id}/services/${serviceId}/transition`, {
        command,
        reason,
      });
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(`Command ${command} applied.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Transition failed', 'error');
    }
  }

  async function runRenew(serviceId: string) {
    try {
      const res = (
        await api.post<{ data: { idempotentReplay: boolean } }>(`/subscribers/${id}/services/${serviceId}/renew`, {
          days: 30,
        })
      ).data;
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push(res.idempotentReplay ? 'Renewal already applied (idempotent).' : 'Service renewed.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Renewal failed', 'error');
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteBody.trim()) return;
    try {
      await api.post(`/subscribers/${id}/notes`, { body: noteBody });
      setNoteBody('');
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Note added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Failed to add note', 'error');
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.patch(`/subscribers/${id}`, {
        displayName: editName.trim(),
        phone: editPhone.trim(),
        email: editEmail.trim() || null,
        partnerRef: editPartnerRef || null,
        taxExempt: editTaxExempt,
      });
      setEditOpen(false);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Subscriber updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function handleProrationPreview() {
    if (!activateTargetId) return;
    try {
      const res = (
        await api.post<{ data: NonNullable<typeof prorationPreview> }>(
          `/subscribers/${id}/services/${activateTargetId}/activate`,
          { days: Number(activateDays) || 30, previewOnly: true, invoiceBehavior: 'NONE_PHASE_2' },
        )
      ).data;
      setProrationPreview(res);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Preview failed', 'error');
    }
  }

  async function handleConfirmActivate(e: React.FormEvent) {
    e.preventDefault();
    if (!activateTargetId) return;
    try {
      await api.post(`/subscribers/${id}/services/${activateTargetId}/activate`, {
        days: Number(activateDays) || 30,
        previewOnly: false,
        invoiceBehavior: 'NONE_PHASE_2',
      });
      setActivateTargetId(null);
      setProrationPreview(null);
      await qc.invalidateQueries({ queryKey: ['subscribers', 'profile', id] });
      toast.push('Service activation queued.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Activation failed', 'error');
    }
  }

  return (
    <div>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h1 style={{ margin: 0, fontSize: 22 }}>{p.header.displayName}</h1>
              <Badge tone="info">{p.header.reference}</Badge>
              <Badge tone={p.header.status === 'ACTIVE' ? 'success' : p.header.status === 'SUSPENDED' ? 'warning' : 'neutral'}>
                {p.header.status}
              </Badge>
            </div>
            <div style={{ fontSize: 13, color: 'var(--isp-muted)', marginTop: 6 }}>
              {p.header.phone} {p.header.email ? `· ${p.header.email}` : ''} · Partner:{' '}
              {p.header.partner ? (
                <Link href={`/partners/${p.header.partner.id}`} style={{ color: 'var(--isp-primary)', fontWeight: 600 }}>
                  {p.header.partner.name} ({p.header.partner.tier})
                </Link>
              ) : (
                <strong>Direct ISP</strong>
              )}{' '}
              · Services: {p.header.serviceSummary.total} total ({p.header.serviceSummary.active} active, {p.header.serviceSummary.pending} pending)
            </div>
          </div>
          <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--isp-muted)' }}>
            <div>{p.header.dueSummaryPlaceholder.message}</div>
            <div>Freshness: {new Date(p.header.freshnessAt).toLocaleTimeString()}</div>
            {perms.has('subscriber.subscriber.update') ? (
              <div style={{ marginTop: 6 }}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEditName(p.header.displayName);
                    setEditPhone(p.header.phone);
                    setEditEmail(p.header.email ?? '');
                    setEditPartnerRef(p.header.partnerRef ?? '');
                    setEditTaxExempt(Boolean((p.overview as { taxExempt?: boolean }).taxExempt));
                    setEditOpen(true);
                  }}
                >
                  Edit / Assign Partner
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </Card>

      <div style={{ marginTop: 14 }}>
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'overview', label: 'Overview' },
            { id: 'services', label: `Services (${p.services.length})` },
            { id: 'billing', label: 'Billing' },
            { id: 'usage', label: 'Usage' },
            { id: 'tickets', label: 'Tickets' },
            { id: 'documents', label: `Documents (${p.documents.length})` },
            { id: 'notes', label: `Notes (${p.notes.length})` },
            { id: 'activity', label: 'Activity' },
          ]}
        />
      </div>

      {tab === 'overview' ? (
        <Card>
          <pre style={{ fontSize: 12, margin: 0, overflowX: 'auto' }}>{JSON.stringify(p.overview, null, 2)}</pre>
        </Card>
      ) : null}

      {tab === 'services' ? (
        p.services.length === 0 ? (
          <EmptyState message="No services attached yet." />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {p.services.map((s) => (
              <Card key={s.id}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>{s.username}</strong> · <Badge tone="info">{s.connectionType}</Badge>{' '}
                    <Badge tone={s.status === 'ACTIVE' ? 'success' : s.status === 'SUSPENDED' ? 'warning' : 'neutral'}>
                      {s.status}
                    </Badge>{' '}
                    <span style={{ fontSize: 12, color: 'var(--isp-muted)' }}>
                      {s.currency} {s.agreedMonthlyMinor}/mo · Provisioning: {s.provisionStatus}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {perms.has('subscriber.service.activate') && s.status !== 'TERMINATED' ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setActivateTargetId(s.id);
                          setActivateDays('30');
                          setProrationPreview(null);
                        }}
                      >
                        Activate / Prorate
                      </Button>
                    ) : null}
                    {perms.has('subscriber.service.renew') && s.allowedCommands.includes('RENEW') ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => void runRenew(s.id)}>
                        Renew
                      </Button>
                    ) : null}
                    {perms.has('subscriber.service.suspend') && s.allowedCommands.includes('SUSPEND') ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => void runServiceCommand(s.id, 'SUSPEND')}>
                        Suspend
                      </Button>
                    ) : null}
                    {perms.has('subscriber.service.reconnect') && s.allowedCommands.includes('RECONNECT') ? (
                      <Button type="button" size="sm" onClick={() => void runServiceCommand(s.id, 'RECONNECT')}>
                        Reconnect
                      </Button>
                    ) : null}
                    {perms.has('subscriber.service.activate') && s.allowedCommands.includes('MARK_PROVISIONED') ? (
                      <Button type="button" size="sm" onClick={() => void runServiceCommand(s.id, 'MARK_PROVISIONED')}>
                        Mark Provisioned
                      </Button>
                    ) : null}
                    {perms.has('subscriber.subscriber.terminate') && s.allowedCommands.includes('TERMINATE') ? (
                      <Button type="button" size="sm" variant="danger" onClick={() => void runServiceCommand(s.id, 'TERMINATE')}>
                        Terminate
                      </Button>
                    ) : null}
                  </div>
                </div>
                {s.renewals.length > 0 ? (
                  <div style={{ marginTop: 10, fontSize: 12, color: 'var(--isp-muted)' }}>
                    Recent renewals:{' '}
                    {s.renewals.slice(0, 3).map((r) => `${r.periodKey} (${r.days}d, ${r.currency} ${r.amountMinor})`).join(' · ')}
                  </div>
                ) : null}
              </Card>
            ))}
          </div>
        )
      ) : null}

      {tab === 'billing' ? (
        p.billing.empty || (!p.billing.invoices?.length && !p.billing.payments?.length) ? (
          <EmptyState message={p.billing.message} />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <Card>
              <strong>Open Due (minor units):</strong> {p.billing.openDueMinor ?? '0'}
            </Card>
            <Table
              rows={p.billing.invoices ?? []}
              emptyText="No invoices yet."
              columns={[
                { key: 'num', header: 'Invoice', render: (i) => <strong>{i.invoiceNumber}</strong> },
                { key: 'status', header: 'Status', render: (i) => <Badge tone="info">{i.status}</Badge> },
                { key: 'total', header: 'Total (minor)', render: (i) => `${i.currency} ${i.totalAmountMinor}` },
                { key: 'due', header: 'Due', render: (i) => i.dueDate },
              ]}
            />
            <Table
              rows={p.billing.payments ?? []}
              emptyText="No payments yet."
              columns={[
                { key: 'rcp', header: 'Receipt', render: (pm) => <strong>{pm.receiptNumber}</strong> },
                { key: 'method', header: 'Method', render: (pm) => pm.method },
                { key: 'amt', header: 'Amount (minor)', render: (pm) => `${pm.currency} ${pm.amountMinor}` },
                { key: 'date', header: 'Date', render: (pm) => pm.paymentDate },
              ]}
            />
          </div>
        )
      ) : null}
      {tab === 'usage' ? <EmptyState message={p.usage.message} /> : null}
      {tab === 'tickets' ? <EmptyState message={p.tickets.message} /> : null}

      {tab === 'documents' ? (
        <Table
          rows={p.documents}
          emptyText="No documents attached yet."
          columns={[
            { key: 'type', header: 'Type', render: (d) => d.docType },
            { key: 'label', header: 'Label', render: (d) => d.label },
            {
              key: 'ver',
              header: 'Status',
              render: (d) => <Badge tone={d.verified ? 'success' : 'neutral'}>{d.verified ? 'Verified' : 'Pending'}</Badge>,
            },
          ]}
        />
      ) : null}

      {tab === 'notes' ? (
        <Card>
          {perms.has('subscriber.subscriber.update') ? (
            <form onSubmit={(e) => void handleAddNote(e)} style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'end' }}>
              <div style={{ flex: 1 }}>
                <Input label="Add note" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} />
              </div>
              <Button type="submit">Add</Button>
            </form>
          ) : null}
          {p.notes.length === 0 ? (
            <EmptyState message="No notes yet." />
          ) : (
            p.notes.map((n) => (
              <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--isp-border)' }}>
                <div>{n.body}</div>
                <div style={{ fontSize: 11, color: 'var(--isp-muted)' }}>{new Date(n.createdAt).toLocaleString()}</div>
              </div>
            ))
          )}
        </Card>
      ) : null}

      {tab === 'activity' ? (
        <Table
          rows={p.activity}
          emptyText="No audit activity yet."
          columns={[
            { key: 'action', header: 'Action', render: (a) => <strong>{a.action}</strong> },
            { key: 'res', header: 'Resource', render: (a) => a.resourceType },
            { key: 'out', header: 'Outcome', render: (a) => <Badge tone="info">{a.outcome}</Badge> },
            { key: 'at', header: 'Time', render: (a) => new Date(a.createdAt).toLocaleString() },
          ]}
        />
      ) : null}

      <Modal open={editOpen} title="Edit Subscriber & Partner Assignment" onClose={() => setEditOpen(false)}>
        <form onSubmit={(e) => void handleSaveEdit(e)}>
          <Input label="Display Name" required value={editName} onChange={(e) => setEditName(e.target.value)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Input label="Phone" required value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
            <Input label="Email" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
          </div>
          <Select
            label="Assigned Partner"
            value={editPartnerRef}
            onChange={(e) => setEditPartnerRef(e.target.value)}
            options={[
              { value: '', label: '(Direct ISP customer)' },
              ...(partnersQuery.data ?? []).map((pt) => ({
                value: pt.id,
                label: `${pt.name} (${pt.tier} · ${pt.code})`,
              })),
            ]}
          />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
            <input type="checkbox" checked={editTaxExempt} onChange={(e) => setEditTaxExempt(e.target.checked)} />
            Tax exempt
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Changes</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(activateTargetId)} title="Activate Service & Proration Preview" onClose={() => setActivateTargetId(null)}>
        <form onSubmit={(e) => void handleConfirmActivate(e)}>
          <p style={{ marginTop: 0, fontSize: 12, color: 'var(--isp-muted)' }}>
            Preview fixed-30 proration (<code>monthly × days ÷ 30</code>) before confirming activation.
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'end', marginBottom: 10 }}>
            <Input label="Activation Days (1–365)" type="number" min={1} max={365} required value={activateDays} onChange={(e) => setActivateDays(e.target.value)} />
            <Button type="button" size="sm" variant="secondary" onClick={() => void handleProrationPreview()}>
              Preview Cost
            </Button>
          </div>
          {prorationPreview ? (
            <Card>
              <div style={{ fontSize: 13 }}>
                <div>Period: <strong>{prorationPreview.periodStart.slice(0, 10)}</strong> → <strong>{prorationPreview.periodEnd.slice(0, 10)}</strong></div>
                <div>Estimated Customer Retail (minor): <strong>{prorationPreview.currency} {prorationPreview.estimatedProratedMinor}</strong></div>
                <div>Estimated Wholesale Cost (minor): <strong>{prorationPreview.currency} {prorationPreview.estimatedWholesaleMinor ?? '0'}</strong></div>
              </div>
            </Card>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <Button type="button" variant="secondary" onClick={() => setActivateTargetId(null)}>
              Cancel
            </Button>
            <Button type="submit">Confirm Activation</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function SubscriberProfilePage() {
  const params = useParams<{ id: string }>();
  return <AppShell>{(me) => <ProfileContent id={params.id} perms={new Set(me.permissions)} />}</AppShell>;
}
