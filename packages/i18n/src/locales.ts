// Supported UI languages (docs/01 §7, docs/14 §7).

export const LOCALES = ['en', 'bn'] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

/** Cookie that remembers the user's choice (set by the client when switching). */
export const LOCALE_COOKIE = 'nexus_locale';

/** Each language's name in that language (shown on the switcher regardless of UI language). */
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', bn: 'বাংলা' };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Picks the UI language: a valid cookie wins, then the browser's first preference
 * (`bn`, `bn-BD`, `bn-IN` → bn), else English.
 */
export function negotiateLocale(input: {
  cookie?: string | null | undefined;
  acceptLanguage?: string | null | undefined;
}): Locale {
  if (isLocale(input.cookie)) return input.cookie;
  const first = input.acceptLanguage?.split(',')[0]?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (first === 'bn' || first.startsWith('bn-')) return 'bn';
  return DEFAULT_LOCALE;
}
