/**
 * Auto-generated from openapi.json by scripts/generate-api-client.ts.
 * Do not edit manually.
 */
export const OPENAPI_VERSION = '0.1.0';
export const API_TITLE = 'ISP CRM Platform API';

export interface ApiOperationMeta {
  readonly method: string;
  readonly path: string;
  readonly summary: string;
  readonly tag: string;
}

export const API_OPERATIONS: readonly ApiOperationMeta[] = [
  {
    method: 'GET',
    path: '/v1/audit',
    summary: 'Read this ISP workspace audit trail (newest first, cursor paginated)',
    tag: 'Audit trail',
  },
  {
    method: 'POST',
    path: '/v1/auth/accept-invite',
    summary: 'Accept an invitation: verify link, set password (new account) and activate membership',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/login',
    summary: 'Log in with email and password (plus TOTP or one-time recovery code when MFA is on)',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/logout',
    summary: 'Revoke the current session and clear cookies',
    tag: 'Authentication',
  },
  {
    method: 'GET',
    path: '/v1/auth/me',
    summary: 'Current user, active workspace and live permissions (flags when a relogin is needed)',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/mfa/enroll',
    summary: 'Start two-factor setup: returns a TOTP secret and otpauth URI',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/mfa/recovery-codes/regenerate',
    summary: 'Invalidate unused recovery codes and issue a fresh batch (requires password step-up)',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/mfa/verify',
    summary: 'Confirm two-factor setup with a 6-digit code, turn MFA on, and issue recovery codes',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/password-reset/confirm',
    summary: 'Consume a single-use password reset token, update password and revoke active sessions',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/password-reset/request',
    summary: 'Request a short-lived password reset token (generic response prevents enumeration)',
    tag: 'Authentication',
  },
  {
    method: 'GET',
    path: '/v1/auth/sessions',
    summary: 'List your active sessions across devices',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/sessions/{sessionId}/revoke',
    summary: 'Revoke one of your own active sessions',
    tag: 'Authentication',
  },
  {
    method: 'POST',
    path: '/v1/auth/sessions/revoke-others',
    summary: 'Revoke all active sessions except the current one',
    tag: 'Authentication',
  },
  {
    method: 'GET',
    path: '/v1/branches',
    summary: 'List branches (branch-scoped staff see only their own branch)',
    tag: 'Branches',
  },
  { method: 'POST', path: '/v1/branches', summary: 'Create a branch (tenant-wide staff only)', tag: 'Branches' },
  { method: 'GET', path: '/v1/branches/{id}', summary: 'Get one branch', tag: 'Branches' },
  { method: 'PATCH', path: '/v1/branches/{id}', summary: 'Rename or deactivate a branch', tag: 'Branches' },
  {
    method: 'GET',
    path: '/v1/dashboard',
    summary: 'Summary cards for the signed-in staff member (respects branch scope and permissions)',
    tag: 'Dashboard',
  },
  { method: 'GET', path: '/v1/files', summary: 'List files in this ISP workspace', tag: 'Files' },
  { method: 'POST', path: '/v1/files', summary: 'Upload a file (max 5 MB; PDF, PNG, JPEG, text or CSV)', tag: 'Files' },
  {
    method: 'GET',
    path: '/v1/files/{id}/download',
    summary: 'Download a file (authorization is checked fresh on every download)',
    tag: 'Files',
  },
  { method: 'GET', path: '/v1/health', summary: 'Liveness + database connectivity check', tag: 'Health' },
  {
    method: 'GET',
    path: '/v1/permissions',
    summary: 'List tenant permissions with caller ceiling flags (greys out non-assignable items)',
    tag: 'Roles & permissions',
  },
  {
    method: 'GET',
    path: '/v1/platform/audit',
    summary: 'Platform-level audit trail across all workspaces',
    tag: 'Platform (vendor only)',
  },
  {
    method: 'POST',
    path: '/v1/platform/exit-tenant',
    summary: 'Exit a switched ISP workspace back to platform-level context (tenant_id NULL)',
    tag: 'Platform (vendor only)',
  },
  {
    method: 'POST',
    path: '/v1/platform/switch-tenant',
    summary: 'Audited Platform Owner context switch into a single active ISP workspace',
    tag: 'Platform (vendor only)',
  },
  {
    method: 'GET',
    path: '/v1/role-templates',
    summary: 'List starter role templates clamped to the caller ceiling',
    tag: 'Roles & permissions',
  },
  { method: 'GET', path: '/v1/settings', summary: 'List typed tenant settings with defaults', tag: 'Settings' },
  {
    method: 'PUT',
    path: '/v1/settings/{key}',
    summary: 'Update one typed tenant setting or secret reference (raw secrets rejected)',
    tag: 'Settings',
  },
  {
    method: 'GET',
    path: '/v1/settings/branch/{branchId}',
    summary: 'List typed branch-scoped settings with defaults',
    tag: 'Settings',
  },
  {
    method: 'PUT',
    path: '/v1/settings/branch/{branchId}/{key}',
    summary: 'Update one typed branch-scoped setting (audited with before/after)',
    tag: 'Settings',
  },
  {
    method: 'GET',
    path: '/v1/settings/entitlements',
    summary: 'List enabled platform modules for this tenant (vendor billing deferred per C-03)',
    tag: 'Settings',
  },
  {
    method: 'PUT',
    path: '/v1/settings/entitlements/{module}',
    summary: 'Toggle a module entitlement flag for this tenant (audited)',
    tag: 'Settings',
  },
  {
    method: 'GET',
    path: '/v1/staff',
    summary: 'List staff memberships in scope, with granted and effective permissions',
    tag: 'Staff & delegation',
  },
  {
    method: 'POST',
    path: '/v1/staff',
    summary: 'Create a staff member directly (with password, no SMTP needed) or via invite link',
    tag: 'Staff & delegation',
  },
  {
    method: 'PATCH',
    path: '/v1/staff/{membershipId}',
    summary: 'Change role template and/or permissions for staff reporting to you',
    tag: 'Staff & delegation',
  },
  {
    method: 'POST',
    path: '/v1/staff/{membershipId}/disable',
    summary: 'Offboard/disable staff: revokes sessions, optionally reassigns direct reports',
    tag: 'Staff & delegation',
  },
  {
    method: 'POST',
    path: '/v1/staff/{membershipId}/resend-invite',
    summary: 'Revoke previous unused invitation tokens and issue a fresh short-lived link',
    tag: 'Staff & delegation',
  },
  {
    method: 'POST',
    path: '/v1/staff/invite',
    summary: 'Create/invite a staff member using a template or custom permissions (password optional)',
    tag: 'Staff & delegation',
  },
  { method: 'GET', path: '/v1/tenants', summary: 'List all ISP workspaces', tag: 'Platform (vendor only)' },
  {
    method: 'POST',
    path: '/v1/tenants',
    summary: 'Create a new ISP workspace with an isolated owner and head office',
    tag: 'Platform (vendor only)',
  },
];
