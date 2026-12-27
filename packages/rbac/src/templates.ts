import { TENANT_PERMISSION_CODES } from './registry';

/**
 * Role templates are starter packs, not ceilings. Assigning a template grants
 * (template ∩ parent ceiling); an admin may then add or remove individual
 * permissions as long as the result never exceeds the parent ceiling.
 */
export interface RoleTemplateDef {
  code: string;
  name: string;
  description: string;
  /** Uses "*" to mean "every tenant-scoped permission". */
  permissions: string[] | '*';
}

export const ROLE_TEMPLATES: readonly RoleTemplateDef[] = [
  {
    code: 'isp_owner',
    name: 'ISP Owner',
    description: 'Full control of one ISP tenant. Root membership; reports to the Platform Owner.',
    permissions: '*',
  },
  {
    code: 'branch_manager',
    name: 'Branch Manager',
    description: 'Runs one branch: its people, customers, renewals and local records.',
    permissions: [
      'organization.branch.read',
      'organization.branch.update',
      'organization.area.read',
      'organization.area.manage',
      'organization.department.read',
      'organization.department.manage',
      'identity.user.read',
      'identity.user.invite',
      'identity.user.update',
      'identity.role.read',
      'system.settings.read',
      'system.audit.read',
      'system.file.read',
      'system.file.upload',
      'subscriber.subscriber.read',
      'subscriber.subscriber.create',
      'subscriber.subscriber.update',
      'subscriber.service.activate',
      'subscriber.service.renew',
      'subscriber.service.suspend',
      'subscriber.service.reconnect',
      'catalog.package.read',
      'billing.invoice.read',
      'billing.payment.read',
      'billing.payment.create',
      'support.ticket.read',
      'support.ticket.create',
      'support.ticket.reply',
      'support.ticket.assign',
      'support.ticket.close',
      'field.workorder.read',
      'field.workorder.assign',
      'report.read',
    ],
  },
  {
    code: 'finance_manager',
    name: 'Finance Manager',
    description: 'Owns the books: invoicing, payments, tax, expenses and settlement approvals.',
    permissions: [
      'billing.invoice.read',
      'billing.invoice.create',
      'billing.invoice.issue',
      'billing.invoice.export',
      'billing.invoice.void',
      'billing.invoice.credit',
      'billing.payment.read',
      'billing.payment.create',
      'billing.payment.refund',
      'billing.payment.reconcile',
      'billing.tax.read',
      'billing.tax.manage',
      'billing.fee.read',
      'billing.fee.manage',
      'finance.account.read',
      'finance.account.manage',
      'finance.journal.read',
      'finance.journal.post',
      'finance.journal.reverse',
      'finance.period.close',
      'finance.expense.read',
      'finance.expense.manage',
      'finance.report.read',
      'finance.report.export',
      'partner.wallet.read',
      'partner.wallet.adjust',
      'partner.commission.manage',
      'partner.settlement.read',
      'partner.settlement.approve',
      'subscriber.subscriber.read',
      'catalog.package.read',
      'system.settings.read',
      'system.audit.read',
      'system.file.read',
      'system.file.upload',
      'report.read',
      'report.export',
      'identity.role.read',
    ],
  },
  {
    code: 'cashier',
    name: 'Cashier',
    description: 'Records counter payments and looks up invoices and customers.',
    permissions: [
      'billing.invoice.read',
      'billing.payment.read',
      'billing.payment.create',
      'subscriber.subscriber.read',
      'catalog.package.read',
      'support.ticket.read',
      'support.ticket.create',
    ],
  },
  {
    code: 'sales_agent',
    name: 'Sales Agent',
    description: 'Signs up customers, records payments and prepares invoices.',
    permissions: [
      'subscriber.subscriber.read',
      'subscriber.subscriber.create',
      'subscriber.subscriber.update',
      'catalog.package.read',
      'billing.invoice.read',
      'billing.invoice.create',
      'billing.payment.read',
      'billing.payment.create',
      'support.ticket.read',
      'support.ticket.create',
      'system.file.read',
      'system.file.upload',
      'partner.partner.read',
    ],
  },
  {
    code: 'network_admin',
    name: 'Network Administrator',
    description: 'Runs routers, RADIUS policies, IP addressing and OLT/ONU equipment.',
    permissions: [
      'network.nas.read',
      'network.nas.manage',
      'network.nas.test',
      'network.policy.read',
      'network.policy.manage',
      'network.policy.publish',
      'network.session.read',
      'network.session.disconnect',
      'network.job.read',
      'network.job.retry',
      'network.ipam.read',
      'network.ipam.manage',
      'ftth.olt.read',
      'ftth.olt.manage',
      'ftth.onu.read',
      'ftth.onu.provision',
      'ftth.onu.diagnose',
      'ftth.onu.reboot',
      'ftth.onu.replace',
      'subscriber.subscriber.read',
      'subscriber.service.suspend',
      'subscriber.service.reconnect',
      'catalog.policy.read',
      'catalog.package.read',
      'system.settings.read',
      'system.audit.read',
      'report.read',
    ],
  },
  {
    code: 'support_agent',
    name: 'Support Agent',
    description: 'Answers customers, handles tickets and performs permitted service actions.',
    permissions: [
      'subscriber.subscriber.read',
      'subscriber.service.renew',
      'subscriber.service.reconnect',
      'support.ticket.read',
      'support.ticket.create',
      'support.ticket.reply',
      'support.ticket.assign',
      'support.ticket.internal_note',
      'support.ticket.close',
      'billing.invoice.read',
      'billing.payment.read',
      'catalog.package.read',
      'communication.message.read',
      'communication.message.send',
      'report.read',
    ],
  },
  {
    code: 'field_technician',
    name: 'Field Technician',
    description: 'Installs and repairs service; sees only assigned work and limited customer data.',
    permissions: [
      'field.workorder.read',
      'field.workorder.manage',
      'field.workorder.complete',
      'subscriber.subscriber.read',
      'subscriber.service.suspend',
      'subscriber.service.reconnect',
      'ftth.onu.read',
      'ftth.onu.diagnose',
      'network.session.read',
      'inventory.item.read',
      'inventory.stock.read',
    ],
  },
  {
    code: 'auditor',
    name: 'Auditor',
    description: 'Read-only oversight of money, access and the audit trail.',
    permissions: [
      'system.audit.read',
      'system.audit.export',
      'finance.journal.read',
      'finance.account.read',
      'finance.report.read',
      'finance.report.export',
      'billing.invoice.read',
      'billing.payment.read',
      'billing.tax.read',
      'partner.wallet.read',
      'subscriber.subscriber.read',
      'identity.role.read',
      'system.settings.read',
      'report.read',
      'report.export',
    ],
  },
];

/** Expands a template's permission list into concrete codes. */
export function resolveTemplatePermissions(template: RoleTemplateDef): string[] {
  return template.permissions === '*' ? [...TENANT_PERMISSION_CODES] : [...template.permissions];
}

export function getRoleTemplate(code: string): RoleTemplateDef | undefined {
  return ROLE_TEMPLATES.find((t) => t.code === code);
}

// Fail fast if a template references a permission that does not exist.
const known = new Set(TENANT_PERMISSION_CODES);
for (const template of ROLE_TEMPLATES) {
  for (const permission of resolveTemplatePermissions(template)) {
    if (!known.has(permission)) {
      throw new Error(`Role template "${template.code}" references unknown permission "${permission}"`);
    }
  }
}

/** The template used for the root membership (ISP Owner) of every new tenant. */
export const ROOT_TEMPLATE_CODE = 'isp_owner';
