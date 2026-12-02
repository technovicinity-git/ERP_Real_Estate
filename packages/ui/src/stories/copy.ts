// Story helper: pick EN or BN text from the Storybook "Language" toolbar global, so every
// story can be checked in Bangla (docs/14 §13; P0-08 AC "BN text renders without overflow").
// Stories only — components themselves never contain text (labels come in as props).
import type { Locale } from '@nexus/i18n';

export type Copy<T> = { en: T; bn: T };

export function storyLocale(globals: Record<string, unknown>): Locale {
  return globals['locale'] === 'bn' ? 'bn' : 'en';
}

export function pick<T>(globals: Record<string, unknown>, copy: Copy<T>): T {
  return copy[storyLocale(globals)];
}

/** Labels the components need as props, in both languages. */
export const UI_LABELS = {
  en: {
    close: 'Close',
    breadcrumbs: 'Breadcrumb',
    mainNav: 'Main navigation',
    openMenu: 'Open menu',
    retry: 'Try again',
    loading: 'Loading…',
  },
  bn: {
    close: 'বন্ধ করুন',
    breadcrumbs: 'ব্রেডক্রাম্ব',
    mainNav: 'প্রধান নেভিগেশন',
    openMenu: 'মেনু খুলুন',
    retry: 'আবার চেষ্টা করুন',
    loading: 'লোড হচ্ছে…',
  },
} satisfies Copy<Record<string, string>>;
