// MSW test server (docs/11 §4: "Frontend unit: Vitest + Testing Library + MSW") and helpers.
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

import { createHttpClient, type HttpClientOptions, type RequestContext } from '../../src/http.js';

export const API = 'http://api.test/api/v1';

export const server = setupServer();

/** Call once per test file: starts MSW; any request without a handler fails (MSW 3: onUnhandledFrame). */
export function setupMswServer() {
  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());
}

export function testClient(
  overrides: Partial<HttpClientOptions> & { context?: RequestContext } = {},
) {
  const { context = { companyId: null, locale: 'en' }, ...rest } = overrides;
  return createHttpClient({
    baseUrl: API,
    getContext: () => context,
    getCsrfToken: () => 'csrf-test-token',
    ...rest,
  });
}

export function errorBody(code: string, message: string, extra: Record<string, unknown> = {}) {
  return { error: { code, message, requestId: 'req_test123', ...extra } };
}
