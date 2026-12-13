'use client';
// Client providers of the vendor console: theme, i18n, TanStack Query + the HTTP client for
// control-api, toasts. Session errors send the user to the right sign-in step.
import {
  ApiClientProvider,
  createHttpClient,
  createQueryClient,
  isApiError,
  isNetworkError,
} from '@nexus/api-client';
import { CP_CSRF_COOKIE } from '@nexus/control-contracts';
import type { Locale, Messages } from '@nexus/i18n';
import { I18nProvider, useI18n } from '@nexus/i18n/react';
import { toast, Toaster } from '@nexus/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from 'next-themes';
import { type ReactNode, useEffect, useState } from 'react';

import { loginUrl, safeNext } from '../lib/safe-next';

/** Pages that handle a missing or partial session themselves. */
const SIGN_IN_PATHS = new Set(['/login', '/login/mfa', '/enroll']);
const API_BASE_URL = '/cp/v1';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

export function Providers({
  locale,
  messages,
  children,
}: {
  locale: Locale;
  messages: Messages;
  children: ReactNode;
}) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <I18nProvider locale={locale} messages={messages}>
        <ApiProviders>
          {children}
          <ThemedToaster />
        </ApiProviders>
      </I18nProvider>
    </ThemeProvider>
  );
}

function ApiProviders({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const [current] = useState(() => {
    let value = { t, locale };
    return { get: () => value, set: (next: typeof value) => void (value = next) };
  });
  useEffect(() => current.set({ t, locale }), [current, t, locale]);

  const [http] = useState(() =>
    createHttpClient({
      baseUrl: API_BASE_URL,
      getContext: () => ({ locale: current.get().locale, companyId: null }),
      getCsrfToken: () => readCookie(CP_CSRF_COOKIE),
    }),
  );
  const [queryClient] = useState(() =>
    createQueryClient({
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
      onSessionExpired: (error) => {
        const { pathname, search } = window.location;
        if (SIGN_IN_PATHS.has(pathname)) return;
        const here = `${pathname}${search}`;
        const next = encodeURIComponent(safeNext(here));
        if (isApiError(error) && error.code === 'MFA_REQUIRED')
          return window.location.assign(`/login/mfa?next=${next}`);
        if (isApiError(error) && error.code === 'MFA_SETUP_REQUIRED')
          return window.location.assign(`/enroll?next=${next}`);
        window.location.assign(
          loginUrl(here, isApiError(error) && error.code === 'SESSION_EXPIRED'),
        );
      },
    }),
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
      containerAriaLabel={t('shell.toasts.label')}
    />
  );
}
