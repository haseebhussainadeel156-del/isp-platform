/** Verified identity attached to every authenticated request by AuthGuard. */
export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  sessionId: string;
  isPlatformOwner: boolean;
  /** True when a Platform Owner explicitly switched into one tenant context (audited). */
  isSwitchedPlatformContext?: boolean;
  tenantId: string | null;
  membershipId: string | null;
  /** Branch scope of the membership: null = all branches of the tenant. */
  branchId: string | null;
  /** Effective permissions frozen into the token at login. */
  tokenPermissions: Set<string>;
  /** Effective permissions right now, computed from the database on every request. */
  currentPermissions: Set<string>;
  ip: string;
  userAgent: string;
  requestId: string;
}
