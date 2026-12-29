/**
 * Permission registry — the single source of truth for every permission code.
 * Seeded into the `permissions` table by packages/database/src/seed.ts.
 * Codes are stable API contracts: rename labels freely, never rename codes casually.
 */

export interface PermissionDef {
  code: string;
  family: string;
  label: string;
  /** Platform permissions belong to the vendor/platform owner and are never delegated to tenant staff. */
  tenantScoped: boolean;
}

function defs(family: string, items: Array<[string, string]>, tenantScoped = true): PermissionDef[] {
  return items.map(([code, label]) => ({ code, family, label, tenantScoped }));
}

const PLATFORM: PermissionDef[] = defs(
  'platform',
  [
    ['platform.tenant.read', 'View ISP tenants'],
    ['platform.tenant.create', 'Create ISP tenants'],
    ['platform.tenant.manage', 'Suspend or update ISP tenants'],
    ['platform.health.read', 'View platform health'],
    ['platform.audit.read', 'Read the platform audit trail'],
    ['platform.support.impersonate', 'Time-limited platform support access (deferred)'],
  ],
  false,
);

const TENANT: PermissionDef[] = [
  ...defs('organization', [
    ['organization.branch.read', 'View branches'],
    ['organization.branch.create', 'Create branches'],
    ['organization.branch.update', 'Edit branches'],
    ['organization.area.read', 'View areas'],
    ['organization.area.manage', 'Manage areas'],
    ['organization.department.read', 'View departments'],
    ['organization.department.manage', 'Manage departments'],
  ]),
  ...defs('identity', [
    ['identity.user.read', 'View staff'],
    ['identity.user.invite', 'Invite staff'],
    ['identity.user.update', 'Change staff roles and permissions'],
    ['identity.user.disable', 'Disable staff access'],
    ['identity.role.read', 'View roles and permission catalogue'],
    ['identity.role.assign', 'Assign role templates'],
    ['identity.session.read', 'View active sessions'],
    ['identity.session.revoke', 'Revoke sessions'],
  ]),
  ...defs('system', [
    ['system.settings.read', 'View settings'],
    ['system.settings.manage', 'Change settings'],
    ['system.audit.read', 'Read audit trail'],
    ['system.audit.export', 'Export audit trail'],
    ['system.file.read', 'View files'],
    ['system.file.upload', 'Upload files'],
    ['system.file.delete', 'Delete files'],
    ['system.integration.manage', 'Manage integrations'],
  ]),
  ...defs('subscriber', [
    ['subscriber.subscriber.read', 'View subscribers'],
    ['subscriber.subscriber.create', 'Create subscribers'],
    ['subscriber.subscriber.update', 'Edit subscribers'],
    ['subscriber.subscriber.duplicate_override', 'Override duplicate subscriber warning'],
    ['subscriber.subscriber.import', 'Import subscribers'],
    ['subscriber.subscriber.export', 'Export subscribers'],
    ['subscriber.subscriber.terminate', 'Terminate subscribers'],
    ['subscriber.service.activate', 'Activate service'],
    ['subscriber.service.renew', 'Renew service'],
    ['subscriber.service.suspend', 'Suspend service'],
    ['subscriber.service.reconnect', 'Reconnect service'],
    ['subscriber.service.migrate', 'Migrate service'],
    ['subscriber.service.disconnect', 'Disconnect service'],
    ['subscriber.document.read', 'View subscriber documents'],
    ['subscriber.document.upload', 'Upload subscriber documents'],
    ['subscriber.document.verify', 'Verify subscriber documents'],
    ['subscriber.document.export', 'Export subscriber documents'],
  ]),
  ...defs('catalog', [
    ['catalog.package.read', 'View packages'],
    ['catalog.package.create', 'Create packages'],
    ['catalog.package.update', 'Edit packages'],
    ['catalog.package.archive', 'Archive packages'],
    ['catalog.price.assign', 'Assign prices'],
    ['catalog.price.override', 'Override below-cost retail prices'],
    ['catalog.policy.read', 'View service policies'],
    ['catalog.policy.publish', 'Publish service policies'],
  ]),
  ...defs('billing', [
    ['billing.invoice.read', 'View invoices'],
    ['billing.invoice.create', 'Create invoices'],
    ['billing.invoice.issue', 'Issue invoices'],
    ['billing.invoice.export', 'Export invoices'],
    ['billing.invoice.void', 'Void invoices'],
    ['billing.invoice.credit', 'Issue credit notes'],
    ['billing.payment.read', 'View payments'],
    ['billing.payment.create', 'Record payments'],
    ['billing.payment.refund', 'Refund payments'],
    ['billing.payment.reconcile', 'Reconcile payments'],
    ['billing.tax.read', 'View tax settings'],
    ['billing.tax.manage', 'Manage tax settings'],
    ['billing.fee.read', 'View fee rules'],
    ['billing.fee.manage', 'Manage fee rules'],
    ['billing.writeoff.approve', 'Approve bad-debt write-offs'],
    ['billing.handover.confirm', 'Confirm staff cash handovers'],
  ]),
  ...defs('finance', [
    ['finance.account.read', 'View chart of accounts'],
    ['finance.account.manage', 'Manage chart of accounts'],
    ['finance.journal.read', 'View journals'],
    ['finance.journal.post', 'Post journals'],
    ['finance.journal.reverse', 'Reverse journals'],
    ['finance.period.close', 'Close fiscal periods'],
    ['finance.period.reopen', 'Reopen closed fiscal periods'],
    ['finance.expense.read', 'View expenses'],
    ['finance.expense.manage', 'Manage expenses'],
    ['finance.report.read', 'View financial reports'],
    ['finance.report.export', 'Export financial reports'],
  ]),
  ...defs('partner', [
    ['partner.partner.read', 'View partners'],
    ['partner.partner.create', 'Create partners'],
    ['partner.partner.update', 'Edit partners'],
    ['partner.wallet.read', 'View partner wallets'],
    ['partner.wallet.topup', 'Top up partner wallets'],
    ['partner.wallet.adjust', 'Adjust partner wallets'],
    ['partner.wallet.withdraw', 'Record partner withdrawals'],
    ['partner.commission.manage', 'Manage commissions'],
    ['partner.settlement.read', 'View settlements'],
    ['partner.settlement.approve', 'Approve settlements'],
  ]),
  ...defs('network', [
    ['network.nas.read', 'View NAS devices'],
    ['network.nas.manage', 'Manage NAS devices'],
    ['network.nas.test', 'Test NAS connectivity'],
    ['network.policy.read', 'View network policies'],
    ['network.policy.manage', 'Manage network policies'],
    ['network.policy.publish', 'Publish network policies'],
    ['network.session.read', 'View live sessions'],
    ['network.session.disconnect', 'Disconnect a session'],
    ['network.job.read', 'View network jobs'],
    ['network.job.retry', 'Retry network jobs'],
    ['network.ipam.read', 'View IP address management'],
    ['network.ipam.manage', 'Manage IP address management'],
  ]),
  ...defs('ftth', [
    ['ftth.olt.read', 'View OLTs'],
    ['ftth.olt.manage', 'Manage OLTs'],
    ['ftth.onu.read', 'View ONUs'],
    ['ftth.onu.provision', 'Provision ONUs'],
    ['ftth.onu.diagnose', 'Diagnose ONUs'],
    ['ftth.onu.reboot', 'Reboot ONUs'],
    ['ftth.onu.replace', 'Replace ONUs'],
  ]),
  ...defs('inventory', [
    ['inventory.item.read', 'View inventory items'],
    ['inventory.item.manage', 'Manage inventory items'],
    ['inventory.stock.read', 'View stock levels'],
    ['inventory.stock.adjust', 'Adjust stock'],
    ['inventory.stock.transfer', 'Transfer stock'],
    ['inventory.purchase.read', 'View purchase orders'],
    ['inventory.purchase.approve', 'Approve purchase orders'],
  ]),
  ...defs('field', [
    ['field.workorder.read', 'View work orders'],
    ['field.workorder.manage', 'Manage work orders'],
    ['field.workorder.assign', 'Assign work orders'],
    ['field.workorder.complete', 'Complete work orders'],
  ]),
  ...defs('support', [
    ['support.ticket.read', 'View tickets'],
    ['support.ticket.create', 'Create tickets'],
    ['support.ticket.reply', 'Reply to tickets'],
    ['support.ticket.assign', 'Assign tickets'],
    ['support.ticket.internal_note', 'Add internal ticket notes'],
    ['support.ticket.close', 'Close tickets'],
  ]),
  ...defs('communication', [
    ['communication.template.manage', 'Manage message templates'],
    ['communication.message.read', 'View message history'],
    ['communication.message.send', 'Send messages'],
  ]),
  ...defs('report', [
    ['report.read', 'View reports'],
    ['report.export', 'Export reports'],
    ['report.schedule', 'Schedule reports'],
  ]),
];

export const PERMISSIONS: readonly PermissionDef[] = [...PLATFORM, ...TENANT];
export const PLATFORM_PERMISSIONS: readonly PermissionDef[] = PLATFORM;
export const TENANT_PERMISSIONS: readonly PermissionDef[] = TENANT;

export const ALL_PERMISSION_CODES: readonly string[] = PERMISSIONS.map((p) => p.code);
export const TENANT_PERMISSION_CODES: readonly string[] = TENANT.map((p) => p.code);

const BY_CODE = new Map(PERMISSIONS.map((p) => [p.code, p]));

export function getPermission(code: string): PermissionDef | undefined {
  return BY_CODE.get(code);
}

export function isKnownPermission(code: string): boolean {
  return BY_CODE.has(code);
}

// Fail fast at import time if the registry ever contains a duplicate.
if (BY_CODE.size !== PERMISSIONS.length) {
  throw new Error('Duplicate permission code in registry');
}
