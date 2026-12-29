import * as crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const ISSUER = 'isp-crm-platform';
const AUDIENCE = 'isp-api';

/**
 * Claims frozen into the session token at login (decision C-21).
 * Gaining a permission therefore requires a fresh login; losing one is
 * detected immediately because the guard also checks the live database.
 */
export interface SessionTokenPayload {
  sub: string; // user id
  sid: string; // session id
  tid: string | null; // active tenant id (null for unswitched Platform Owner)
  mid: string | null; // membership id
  bid: string | null; // branch scope (null = all branches of the tenant)
  po: boolean; // platform owner
  sw?: boolean; // true when Platform Owner switched into a specific tenant context (audited)
  /**
   * Optional legacy snapshot. Modern session tokens omit `perms` to stay well
   * below the 4 KB browser cookie limit; AuthGuard reads the frozen snapshot
   * from `sessions.permissions` in PostgreSQL instead (C-21 still enforced).
   */
  perms?: string[];
}

export function signSessionToken(payload: SessionTokenPayload, secret: string, ttlSeconds: number): string {
  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: ttlSeconds,
  });
}

export function verifySessionToken(token: string, secret: string): SessionTokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const p = decoded as Record<string, unknown>;
    if (typeof p.sub !== 'string' || typeof p.sid !== 'string') return null;
    if (typeof p.po !== 'boolean') return null;
    if (p.perms !== undefined && (!Array.isArray(p.perms) || p.perms.some((x) => typeof x !== 'string'))) {
      return null;
    }
    return {
      sub: p.sub,
      sid: p.sid,
      tid: typeof p.tid === 'string' ? p.tid : null,
      mid: typeof p.mid === 'string' ? p.mid : null,
      bid: typeof p.bid === 'string' ? p.bid : null,
      po: p.po,
      sw: p.sw === true,
      ...(Array.isArray(p.perms) ? { perms: p.perms as string[] } : {}),
    };
  } catch {
    return null;
  }
}

/** URL-safe random token (invitations, CSRF). */
export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Constant-time comparison for CSRF tokens and similar short secrets. */
export function safeEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}
