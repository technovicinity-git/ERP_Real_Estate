// Translation lookup (docs/11 §3.1: `t('re.unit.facing')`, no hard-coded labels).
import en from './dictionaries/en.json' with { type: 'json' };
import type { Locale } from './locales.js';

/** English is the source of truth: every key must exist there. */
export type MessageKey = keyof typeof en;
export type Messages = Partial<Record<MessageKey, string>>;
export type TranslateVars = Record<string, string | number>;
export type Translate = (key: MessageKey, vars?: TranslateVars) => string;

export const englishMessages: Readonly<Record<MessageKey, string>> = en;

export interface TranslatorOptions {
  /** Called when a key is missing in `locale` (dev warnings, missing-translation reports). */
  onMissing?: (key: MessageKey, locale: Locale) => void;
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** Replaces `{name}` with `vars.name`; unknown placeholders are left as-is. */
export function interpolate(template: string, vars?: TranslateVars): string {
  if (!vars) return template;
  return template.replace(PLACEHOLDER, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}

/**
 * Returns `t(key, vars)`. Missing or empty translations fall back to English, then to the
 * key itself — the UI never shows `undefined`.
 */
export function createTranslator(
  locale: Locale,
  messages: Messages,
  options: TranslatorOptions = {},
): Translate {
  return (key, vars) => {
    const own = messages[key];
    if (own) return interpolate(own, vars);
    options.onMissing?.(key, locale);
    return interpolate(englishMessages[key] ?? key, vars);
  };
}
