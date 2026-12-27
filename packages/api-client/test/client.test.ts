import { describe, expect, it, vi } from 'vitest';
import { API_OPERATIONS, ApiClientError, createApiClient, type ApiEnvelope } from '../src';

describe('@isp/api-client contract', () => {
  it('sends credentials, JSON body, CSRF token and parses success envelope', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { ok: true } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const client = createApiClient({
      baseUrl: 'http://localhost:3001/v1',
      fetchImpl: mockFetch as unknown as typeof fetch,
      getCsrfToken: () => 'csrf-123',
    });

    const res = await client.post<ApiEnvelope<{ ok: boolean }>>('/settings/tenant.currency', { value: 'USD' });
    expect(res.data.ok).toBe(true);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:3001/v1/settings/tenant.currency');
    expect(init.credentials).toBe('include');
    expect(init.headers['X-CSRF-Token']).toBe('csrf-123');
  });

  it('throws typed ApiClientError on standard error envelope', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'PERMISSION_RELOGIN_REQUIRED',
            message: 'Please relogin',
            requestId: 'req-999',
          },
        }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      ),
    );

    const client = createApiClient({
      baseUrl: 'http://localhost:3001/v1',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await expect(client.get('/branches')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 403,
      code: 'PERMISSION_RELOGIN_REQUIRED',
      requestId: 'req-999',
    } satisfies Partial<ApiClientError>);
  });

  it('exposes generated OpenAPI operations registry', () => {
    expect(Array.isArray(API_OPERATIONS)).toBe(true);
  });
});
