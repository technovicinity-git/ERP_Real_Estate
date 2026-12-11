// Test wrapper: the same providers the app uses, with fresh stores and QueryClient, and an
// API client whose fetch answers GET /auth/me with the signed-in user fixture.
import { ApiClientProvider, authKeys, createHttpClient, metaKeys } from '@nexus/api-client';
import type { MeResponse } from '@nexus/contracts';
import { englishMessages, type Locale, type Messages } from '@nexus/i18n';
import { I18nProvider } from '@nexus/i18n/react';
import { createStores, type Stores, StoresProvider } from '@nexus/stores';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import type { ReactNode } from 'react';

import { bootstrapFixture } from './fixtures/bootstrap';
import { meFixture } from './fixtures/me';
import { FakeNotifications } from './fixtures/notifications';

export function makeWrapper({
  locale = 'en',
  messages = englishMessages,
  me = meFixture(),
  notifications = new FakeNotifications(),
}: {
  locale?: Locale;
  messages?: Messages;
  me?: MeResponse;
  notifications?: FakeNotifications;
} = {}) {
  const stores: Stores = createStores();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Already known, like after the shell's first /auth/me — components render at once.
  queryClient.setQueryData(authKeys.me(), me);
  queryClient.setQueryData(metaKeys.bootstrap(locale), bootstrapFixture());
  const http = createHttpClient({
    baseUrl: 'http://api.test/api/v1',
    getContext: () => ({ locale, companyId: null }),
    getCsrfToken: () => 'csrf-test',
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (new URL(url).pathname.endsWith('/auth/me')) return Response.json(me);
      if (new URL(url).pathname.endsWith('/meta/bootstrap'))
        return Response.json(bootstrapFixture());
      const fake = await notifications.respond(url, input instanceof Request ? input : init);
      return (
        fake ??
        Response.json(
          { error: { code: 'NOT_FOUND', message: 'x', requestId: 'req_t' } },
          { status: 404 },
        )
      );
    },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <ApiClientProvider http={http}>
          <I18nProvider locale={locale} messages={messages}>
            <StoresProvider stores={stores}>{children}</StoresProvider>
          </I18nProvider>
        </ApiClientProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
  return { stores, queryClient, wrapper, notifications };
}
