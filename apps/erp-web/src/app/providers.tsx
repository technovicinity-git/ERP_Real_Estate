'use client';
// App-wide client providers (docs/11 §3.2): theme, i18n, client stores, TanStack Query + API
// client, toasts.
import {
  ApiClientProvider,
  createHttpClient,
  createQueryClient,
  isApiError,
  isNetworkError,
} from '@nexus/api-client';
import type { Locale, Messages } from '@nexus/i18n';
import { I18nProvider, useI18n } from '@nexus/i18n/react';
import {
  bindCompanyScope,
  type Preferences,
  StoresProvider,
  useSessionStore,
  useStoreApis,
} from '@nexus/stores';
import { toast, Toaster } from '@nexus/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from 'next-themes';
import { Fragment, type ReactNode, useEffect, useState } from 'react';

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
          <ApiProviders>
            <CompanyScope>{children}</CompanyScope>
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
        const ref = isApiError(error) ? error.requestId : undefined;
        toast.error(ref ? tr('errors.unexpected', { ref }) : tr('errors.unexpectedNoRef'), {
          id: 'unexpected-error',
        });
      },
      // The login redirect arrives with auth (P1-02).
      onSessionExpired: () => {
        toast.error(current.get().t('errors.sessionExpired'), { id: 'session-expired' });
      },
    }),
  );

  // All server data is company-scoped (11 §3.3 rule 8): a switch drops everything cached
  // (clear() also aborts in-flight requests) and the grid selections of the old company.
  useEffect(
    () =>
      bindCompanyScope(session, () => {
        queryClient.clear();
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

/**
 * Remounts the page when the company changes, so every query observer starts over against
 * the cleared cache and no form keeps the old company's values.
 */
function CompanyScope({ children }: { children: ReactNode }) {
  const companyId = useSessionStore((s) => s.companyId);
  return <Fragment key={companyId ?? 'default'}>{children}</Fragment>;
}

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return <Toaster theme={resolvedTheme === 'dark' ? 'dark' : 'light'} />;
}
