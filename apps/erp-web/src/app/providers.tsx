'use client';
// App-wide client providers (docs/11 §3.2): theme, i18n, client stores, TanStack Query + API
// client, toasts.
import {
  ApiClientProvider,
  authKeys,
  createHttpClient,
  createQueryClient,
  isApiError,
  isNetworkError,
} from '@nexus/api-client';
import type { Locale, Messages } from '@nexus/i18n';
import { I18nProvider, useI18n } from '@nexus/i18n/react';
import { bindCompanyScope, type Preferences, StoresProvider, useStoreApis } from '@nexus/stores';
import { toast, Toaster } from '@nexus/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from 'next-themes';
import { type ReactNode, useEffect, useState } from 'react';

import { GlobalShortcuts } from '../features/shell/use-global-shortcuts';
import { loginUrl, safeNext } from '../lib/safe-next';

/** Pages that handle a missing session themselves (no redirect loop). */
const SIGN_IN_PATHS = new Set(['/login', '/login/mfa', '/forgot-password', '/portal/invite']);

/** Same origin; next.config rewrites /api/* to erp-api (Caddy does it in production). */
const API_BASE_URL = '/api/v1';

interface ProvidersProps {
  locale: Locale;
  messages: Messages;
  /** From the `nexus_prefs` cookie, read on the server. */
  preferences: Preferences;
  children: ReactNode;
}

export function Providers({ locale, messages, preferences, children }: ProvidersProps) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <I18nProvider locale={locale} messages={messages}>
        <StoresProvider initialPreferences={preferences}>
          <GlobalShortcuts />
          <ApiProviders>
            {/* The page content is keyed by company inside ErpShell (remount on switch). */}
            {children}
            <ThemedToaster />
          </ApiProviders>
        </StoresProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

/** Latest translator + language, read by the clients at request/error time (not during render). */
interface Current {
  t: ReturnType<typeof useI18n>['t'];
  locale: Locale;
}

function createCurrentHolder(initial: Current) {
  let value = initial;
  return { get: () => value, set: (next: Current) => void (value = next) };
}

/**
 * One QueryClient and one HTTP client per browser session (never shared between server
 * requests). They are created once; the current language and translator are read through
 * a holder at request/error time, so a language switch applies to the very next request.
 */
function ApiProviders({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const { session, grid } = useStoreApis();
  const [current] = useState(() => createCurrentHolder({ t, locale }));
  useEffect(() => current.set({ t, locale }), [current, t, locale]);

  const [http] = useState(() =>
    createHttpClient({
      baseUrl: API_BASE_URL,
      // Read per request: a company or language switch applies to the very next call.
      getContext: () => ({ locale: current.get().locale, companyId: session.getState().companyId }),
    }),
  );

  const [queryClient] = useState(() =>
    createQueryClient({
      // 14 §6: friendly message + request id for support; one toast at a time (stable id).
      onUnexpectedError: (error) => {
        const { t: tr } = current.get();
        if (isNetworkError(error)) {
          toast.error(tr('errors.network'), { id: 'network-error' });
          return;
        }
        // An update is running (10 §5): the proxy answers MAINTENANCE until it is done.
        if (isApiError(error) && error.code === 'MAINTENANCE') {
          toast.info(tr('errors.maintenance'), { id: 'maintenance' });
          return;
        }
        const ref = isApiError(error) ? error.requestId : undefined;
        toast.error(ref ? tr('errors.unexpected', { ref }) : tr('errors.unexpectedNoRef'), {
          id: 'unexpected-error',
        });
      },
      // View-as ended because the administrator's own access shrank (P1-04c): end it and
      // reload as themselves.
      onViewAsEnded: () => {
        const { t: tr } = current.get();
        toast.error(tr('viewAs.ended'), { id: 'view-as-ended' });
        void http
          .post('/auth/view-as/stop')
          .catch(() => undefined)
          .then(() => window.location.assign('/'));
      },
      // No session (any more): back to sign-in, returning here afterwards (09 §1). A full
      // navigation, so nothing of the previous session stays in memory.
      onSessionExpired: (error) => {
        const { pathname, search } = window.location;
        if (SIGN_IN_PATHS.has(pathname) || pathname.startsWith('/pay/')) return;
        const here = `${pathname}${search}`;
        // Password accepted, code still due (P1-03): back to the code step, not sign-in.
        if (isApiError(error) && error.code === 'MFA_REQUIRED') {
          window.location.assign(`/login/mfa?next=${encodeURIComponent(safeNext(here))}`);
          return;
        }
        const expired = isApiError(error) && error.code === 'SESSION_EXPIRED';
        window.location.assign(loginUrl(here, expired));
      },
    }),
  );

  // Business data is company-scoped (11 §3.3 rule 8): a switch drops it (removing a query
  // also aborts its in-flight request) and the old company's grid selections. Who is signed
  // in doesn't change, so the user's own queries (/auth/me) stay — no flicker, no refetch.
  useEffect(
    () =>
      bindCompanyScope(session, () => {
        queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== authKeys.all[0] });
        // Permissions depend on the company (09 §2.5): refresh them, keeping the old answer
        // on screen until the new one arrives (no flicker).
        void queryClient.invalidateQueries({ queryKey: authKeys.me() });
        grid.getState().clearAll();
      }),
    [session, grid, queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider http={http}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
}

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  const { t } = useI18n();
  return (
    <Toaster
      theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      // Not sonner's default "Notifications": that is the bell (14 §6).
      containerAriaLabel={t('shell.toasts.label')}
    />
  );
}
