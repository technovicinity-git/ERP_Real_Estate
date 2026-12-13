// Typed fetch wrapper (docs/11 §3.2–3.3, docs/07 §1–2). The ONLY place the browser calls
// the API; components use the hooks built on it, never this directly.
import { CSRF_COOKIE, CSRF_HEADER, ErrorResponseSchema } from '@nexus/contracts';
import type { z } from 'zod';

import { ApiError, NetworkError } from './errors.js';

export interface RequestContext {
  /** Sent as X-Company-Id (07 §1). */
  companyId: string | null;
  /** Sent as Accept-Language. */
  locale: string;
}

export type QueryValue = string | number | boolean | null | undefined | object;

export interface RequestOptions<S extends z.ZodType | undefined = undefined> {
  /** Query parameters. Objects (e.g. `filter`) are sent as JSON (07 §3); arrays repeat. */
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** A file sent as-is, with its own type as Content-Type (uploads). Instead of `body`. */
  file?: Blob;
  /** `blob`: the body is returned as a Blob (downloads), not parsed as JSON. */
  responseType?: 'json' | 'blob';
  /** Response schema: the parsed, typed body is returned; a mismatch throws INTERNAL. */
  schema?: S;
  /** For money-posting actions (07 §1). One key per user action. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

type Result<S> = S extends z.ZodType ? z.output<S> : unknown;

export interface HttpClient {
  get<S extends z.ZodType | undefined = undefined>(
    path: string,
    options?: RequestOptions<S>,
  ): Promise<Result<S>>;
  post<S extends z.ZodType | undefined = undefined>(
    path: string,
    options?: RequestOptions<S>,
  ): Promise<Result<S>>;
  put<S extends z.ZodType | undefined = undefined>(
    path: string,
    options?: RequestOptions<S>,
  ): Promise<Result<S>>;
  patch<S extends z.ZodType | undefined = undefined>(
    path: string,
    options?: RequestOptions<S>,
  ): Promise<Result<S>>;
  delete<S extends z.ZodType | undefined = undefined>(
    path: string,
    options?: RequestOptions<S>,
  ): Promise<Result<S>>;
}

export interface HttpClientOptions {
  /** e.g. '/api/v1' (same origin; erp-web proxies it to erp-api). */
  baseUrl: string;
  /** Read on every request, so company/language switches apply immediately. */
  getContext: () => RequestContext;
  /** Double-submit CSRF token (07 §1). Default: the `nexus_csrf` cookie. */
  getCsrfToken?: () => string | undefined;
  fetch?: typeof fetch;
  /** Default 30 s. */
  timeoutMs?: number;
}

// One definition, shared with erp-api (07 §1).
export { CSRF_COOKIE, CSRF_HEADER };
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Reads the CSRF cookie set by the API (P1-02). Undefined outside the browser. */
export function readCsrfCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${CSRF_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(CSRF_COOKIE.length + 1)) : undefined;
}

/** `{ page: 2, filter: {...}, ids: [1, 2], q: undefined }` → `page=2&filter=%7B…%7D&ids=1&ids=2`. */
export function toQueryString(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) params.append(key, String(item));
    } else if (typeof value === 'object') {
      params.append(key, JSON.stringify(value));
    } else {
      params.append(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

async function toApiError(response: Response): Promise<ApiError> {
  const headerRequestId = response.headers.get('x-request-id') ?? undefined;
  const retryAfter = Number(response.headers.get('retry-after'));
  const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const parsed = ErrorResponseSchema.safeParse(body);
  if (parsed.success) {
    const { code, message, details, rule, requestId } = parsed.data.error;
    return new ApiError(code, message, {
      httpStatus: response.status,
      requestId,
      retryAfterSeconds,
      ...(details ? { details } : {}),
      ...(rule ? { rule } : {}),
    });
  }
  // Not our error format (e.g. a proxy's HTML 502): keep the status and request id.
  return new ApiError(
    response.status === 404 ? 'NOT_FOUND' : 'INTERNAL',
    `HTTP ${response.status}`,
    {
      httpStatus: response.status,
      requestId: headerRequestId,
    },
  );
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const getCsrf = options.getCsrfToken ?? readCsrfCookie;
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function request(
    method: string,
    path: string,
    opts: RequestOptions<z.ZodType | undefined> = {},
  ) {
    const context = options.getContext();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': context.locale,
      ...(context.companyId ? { 'X-Company-Id': context.companyId } : {}),
      ...opts.headers,
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.file) headers['Content-Type'] = opts.file.type || 'application/octet-stream';
    if (MUTATING.has(method)) {
      const csrf = getCsrf();
      if (csrf) headers[CSRF_HEADER] = csrf;
    }
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl}${path}${toQueryString(opts.query)}`, {
        method,
        headers,
        credentials: 'include',
        signal,
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        ...(opts.file ? { body: opts.file } : {}),
      });
    } catch (cause) {
      // The caller cancelled (TanStack Query unmount/refetch): let that abort propagate.
      if (opts.signal?.aborted) throw cause;
      throw new NetworkError(timeout.aborted ? 'timeout' : 'offline', { cause });
    }

    if (!response.ok) throw await toApiError(response);
    if (response.status === 204) return undefined;
    if (opts.responseType === 'blob') return response.blob();

    const body: unknown = await response.json().catch(() => undefined);
    if (!opts.schema) return body;
    const parsed = opts.schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError('INTERNAL', 'Unexpected response from server', {
        httpStatus: response.status,
        requestId: response.headers.get('x-request-id') ?? undefined,
        cause: parsed.error,
      });
    }
    return parsed.data;
  }

  const method = (name: string) => (path: string, opts?: RequestOptions<z.ZodType | undefined>) =>
    request(name, path, opts);

  return {
    get: method('GET'),
    post: method('POST'),
    put: method('PUT'),
    patch: method('PATCH'),
    delete: method('DELETE'),
  } as HttpClient;
}
