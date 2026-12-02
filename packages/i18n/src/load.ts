// Loads one language's dictionary on demand, so the browser only downloads the active one.
import type { Locale } from './locales.js';
import {
  createTranslator,
  type Messages,
  type Translate,
  type TranslatorOptions,
} from './translate.js';

const loaders: Record<Locale, () => Promise<Messages>> = {
  en: async () => (await import('./dictionaries/en.json', { with: { type: 'json' } })).default,
  bn: async () => (await import('./dictionaries/bn.json', { with: { type: 'json' } })).default,
};

export function loadMessages(locale: Locale): Promise<Messages> {
  return loaders[locale]();
}

/** Server-side convenience: load + create a translator in one call. */
export async function getTranslator(
  locale: Locale,
  options?: TranslatorOptions,
): Promise<Translate> {
  return createTranslator(locale, await loadMessages(locale), options);
}
