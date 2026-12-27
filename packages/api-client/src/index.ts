/**
 * Typed HTTP client wrapper shared by apps/web and integration tests.
 * Uses the platform's standard envelopes:
 *   - Success: { data: T }
 *   - Paged:   { data: T[], meta: { nextCursor, hasMore } }
 *   - Error:   { error: { code, message, fields?, requestId? } }
 */
export * from './generated';

export interface ApiEnvelope<T> {
  data: T;
}

export interface ApiPagedMeta {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApiPagedEnvelope<T> {
  data: T[];
  meta: ApiPagedMeta;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, unknown>;
  requestId?: string;
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody;
}

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, unknown>,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  getCsrfToken?: () => string | null;
}

export interface ApiClient {
  request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options?: { body?: unknown; query?: Record<string, string | number | boolean | undefined>; requestId?: string },
  ): Promise<T>;
  get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  async function request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    reqOptions: {
      body?: unknown;
      query?: Record<string, string | number | boolean | undefined>;
      requestId?: string;
    } = {},
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
    if (reqOptions.query) {
      for (const [k, v] of Object.entries(reqOptions.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (reqOptions.body !== undefined) headers['Content-Type'] = 'application/json';
    if (reqOptions.requestId) headers['X-Request-Id'] = reqOptions.requestId;
    if (method !== 'GET' && options.getCsrfToken) {
      const csrf = options.getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }

    const res = await fetchFn(url.toString(), {
      method,
      headers,
      credentials: 'include',
      ...(reqOptions.body !== undefined ? { body: JSON.stringify(reqOptions.body) } : {}),
    });

    const contentType = res.headers.get('content-type') ?? '';
    const json = contentType.includes('application/json') ? await res.json() : null;

    if (!res.ok) {
      const errBody = (json as Partial<ApiErrorEnvelope> | null)?.error;
      throw new ApiClientError(
        res.status,
        errBody?.code ?? 'REQUEST_FAILED',
        errBody?.message ?? `Request failed with status ${res.status}`,
        errBody?.fields,
        errBody?.requestId,
      );
    }

    return json as T;
  }

  return {
    request,
    get: (path, query) => request('GET', path, { query }),
    post: (path, body) => request('POST', path, { body }),
    put: (path, body) => request('PUT', path, { body }),
    patch: (path, body) => request('PATCH', path, { body }),
    delete: (path) => request('DELETE', path),
  };
}
