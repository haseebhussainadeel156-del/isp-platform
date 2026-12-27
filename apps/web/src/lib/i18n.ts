/**
 * Centralized UI strings (i18n scaffold — English only per D-005 default).
 * Every visible label lives here so future locales swap cleanly.
 */
export const en = {
  appName: 'ISP Platform',
  nav: {
    dashboard: 'Dashboard',
    platform: 'Platform',
    branches: 'Branches',
    staff: 'Staff',
    roles: 'Roles & Permissions',
    settings: 'Settings',
    audit: 'Audit Log',
  },
  common: {
    signOut: 'Sign out',
    create: 'Create',
    save: 'Save',
    cancel: 'Cancel',
    loading: 'Loading…',
    retry: 'Try again',
    exitWorkspace: 'Exit workspace',
    reloginBanner: 'Your permissions changed. Log out and back in to activate newly granted permissions.',
    switchedBanner: 'Viewing ISP workspace as Platform Owner (audited support context).',
  },
  login: {
    title: 'Sign in',
    subtitle: 'Access your ISP workspace or platform console.',
    email: 'Email',
    password: 'Password',
    tenantSlug: 'Workspace slug (optional)',
    totp: 'Authenticator 6-digit code (if MFA enabled)',
    recoveryCode: 'Or one-time recovery code',
    submit: 'Sign in',
  },
  platform: {
    title: 'Platform Console',
    createIsp: 'Create ISP',
    tenantsTab: 'ISP Workspaces',
    auditTab: 'Platform Audit',
    healthTab: 'System Health',
  },
  branches: {
    title: 'Branches',
    createBranch: 'New branch',
  },
  staff: {
    title: 'Staff & Delegation',
    invite: 'Add staff',
    disable: 'Disable',
  },
  roles: {
    title: 'Roles & Permissions',
    templatesTab: 'Role Templates',
    catalogTab: 'Permission Catalog',
  },
  settings: {
    title: 'Settings & Entitlements',
    tenantTab: 'Tenant Settings',
    entitlementsTab: 'Module Entitlements',
    secretsTab: 'Secret References',
  },
  audit: {
    title: 'Audit Trail',
  },
} as const;

export const t = en;
