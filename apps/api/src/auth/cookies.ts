import type { Response } from 'express';
import { getEnv } from '@isp/config';

export const SESSION_COOKIE = 'isp_session';
export const CSRF_COOKIE = 'isp_csrf';

export function setAuthCookies(res: Response, token: string, csrfToken: string, expiresAt: Date): void {
  const env = getEnv();
  const maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  const common = { sameSite: 'lax' as const, secure: env.COOKIE_SECURE, path: '/' };
  res.cookie(SESSION_COOKIE, token, { ...common, httpOnly: true, maxAge });
  // Readable by the browser on purpose: the SPA echoes it in the X-CSRF-Token header.
  res.cookie(CSRF_COOKIE, csrfToken, { ...common, httpOnly: false, maxAge });
}

export function clearAuthCookies(res: Response): void {
  const env = getEnv();
  const common = { sameSite: 'lax' as const, secure: env.COOKIE_SECURE, path: '/' };
  res.clearCookie(SESSION_COOKIE, { ...common, httpOnly: true });
  res.clearCookie(CSRF_COOKIE, { ...common, httpOnly: false });
}
