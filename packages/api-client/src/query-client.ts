// QueryClient factory with the project defaults (docs/11 §3.3 rules 5, 7). The app wires
// the callbacks to its toasts / login flow; this package has no UI.
import { MutationCache, type Query, QueryCache, QueryClient } from '@tanstack/react-query';

import { isApiError, isSessionError, isUnexpectedError } from './errors.js';

/** staleTime per data kind (11 §3.3 rule 7). */
export const STALE_TIME = {
  list: 30_000,
  record: 30_000,
  metadata: 5 * 60_000,
} as const;

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: QueryMetaOptions;
    mutationMeta: QueryMetaOptions;
  }
}

export interface QueryMetaOptions extends Record<string, unknown> {
  /** Don't toast unexpected errors for this query/mutation (the screen shows its own state). */
  silent?: boolean;
  /**
   * Called without a session on purpose (login, CSRF token): a 401 here is an answer for
   * the screen (e.g. wrong password), not an expired session — never redirect for it.
   */
  public?: boolean;
}

export interface QueryClientCallbacks {
  /** Network/5xx/INTERNAL errors — show a toast with the request id (14 §6). */
  onUnexpectedError?: (error: unknown) => void;
  /**
   * 401 SESSION_EXPIRED / UNAUTHENTICATED — send the user to log in (P1-02); MFA_REQUIRED —
   * to the code step (P1-03). The error tells which.
   */
  onSessionExpired?: (error: unknown) => void;
  /**
   * VIEW_AS_ENDED (P1-04c): the administrator's own access no longer covers the user they
   * view as — end view-as and reload as themselves.
   */
  onViewAsEnded?: (error: unknown) => void;
}

export function createQueryClient(callbacks: QueryClientCallbacks = {}): QueryClient {
  const handle = (error: unknown, meta: QueryMetaOptions | undefined) => {
    if (isSessionError(error) && !meta?.public) {
      callbacks.onSessionExpired?.(error);
      return;
    }
    if (isApiError(error) && error.code === 'VIEW_AS_ENDED') {
      callbacks.onViewAsEnded?.(error);
      return;
    }
    // Validation, business-rule, conflict and permission errors are shown by the screen
    // (inline, conflict dialog, …) — never as a generic toast (11 §3.3 rule 5).
    if (meta?.silent || !isUnexpectedError(error)) return;
    callbacks.onUnexpectedError?.(error);
  };

  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query: Query<unknown, unknown, unknown>) => handle(error, query.meta),
    }),
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) => handle(error, mutation.meta),
    }),
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME.list,
        // Retry once, and only when retrying can help (network/5xx). A 4xx answer will not
        // change by asking again.
        retry: (failureCount, error) =>
          failureCount < 1 &&
          isUnexpectedError(error) &&
          !(isApiError(error) && error.httpStatus === 429),
      },
      mutations: { retry: 0 },
    },
  });
}
