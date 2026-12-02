// Test wrapper: the same providers the app uses, with fresh stores and QueryClient.
import { englishMessages, type Locale, type Messages } from '@nexus/i18n';
import { I18nProvider } from '@nexus/i18n/react';
import { createStores, type Stores, StoresProvider } from '@nexus/stores';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import type { ReactNode } from 'react';

export function makeWrapper({
  locale = 'en',
  messages = englishMessages,
}: { locale?: Locale; messages?: Messages } = {}) {
  const stores: Stores = createStores();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <I18nProvider locale={locale} messages={messages}>
          <StoresProvider stores={stores}>{children}</StoresProvider>
        </I18nProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
  return { stores, queryClient, wrapper };
}
