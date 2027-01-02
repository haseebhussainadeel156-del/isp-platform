'use client';

import { createApiClient, type ApiEnvelope } from '@isp/api-client';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/v1';

export const api = createApiClient({
  baseUrl: API_BASE_URL,
  getCsrfToken: () => readCookie('isp_csrf'),
});

export interface MePayload {
  user: {
    id: string;
    email: string;
    name: string;
    isPlatformOwner: boolean;
    mfaEnabled: boolean;
  };
  context: {
    isPlatformOwner: boolean;
    isSwitchedPlatformContext: boolean;
    tenantId: string | null;
    tenantName: string | null;
    tenantSlug: string | null;
    membershipId: string | null;
    branchId: string | null;
    partnerId?: string | null;
    roleTemplateCode: string | null;
  };
  permissions: string[];
  pendingRelogin: boolean;
  gainedPermissions: string[];
  lostPermissions: string[];
}

export async function fetchMe(): Promise<MePayload> {
  const res = await api.get<ApiEnvelope<MePayload>>('/auth/me');
  return res.data;
}
