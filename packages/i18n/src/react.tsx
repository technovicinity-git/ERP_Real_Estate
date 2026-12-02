'use client';
// React bindings: <I18nProvider> + useI18n(). Switching language is instant (no reload,
// docs/14 §7) and remembered in a cookie so the server renders the same language next time.
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

import { loadMessages } from './load.js';
import { type Locale, LOCALE_COOKIE } from './locales.js';
import { createTranslator, type Messages, type Translate } from './translate.js';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export interface I18nContextValue {
  locale: Locale;
  t: Translate;
  /**
   * Loads the dictionary, re-renders, stores the choice in a cookie and sets <html lang>.
   * Resolves to the new language's `t`, e.g. for a confirmation toast in that language.
   */
  setLocale: (locale: Locale) => Promise<Translate>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  locale: Locale;
  messages: Messages;
  children: ReactNode;
}

export function I18nProvider({ locale, messages, children }: I18nProviderProps) {
  const [state, setState] = useState({ locale, messages });

  const setLocale = useCallback(async (next: Locale) => {
    const nextMessages = await loadMessages(next);
    setState({ locale: next, messages: nextMessages });
    persistLocale(next);
    return createTranslator(next, nextMessages);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({ locale: state.locale, t: createTranslator(state.locale, state.messages), setLocale }),
    [state, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n() must be used inside <I18nProvider>');
  return value;
}

function persistLocale(locale: Locale): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure}`;
  document.documentElement.lang = locale;
}
