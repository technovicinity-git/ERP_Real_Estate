import { describe, expect, it, vi } from 'vitest';

import bn from '../../src/dictionaries/bn.json' with { type: 'json' };
import en from '../../src/dictionaries/en.json' with { type: 'json' };
import { getTranslator, loadMessages } from '../../src/load.js';
import { isLocale, LOCALE_NAMES, LOCALES, negotiateLocale } from '../../src/locales.js';
import { createTranslator, interpolate, type MessageKey } from '../../src/translate.js';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('dictionaries', () => {
  it('bn has exactly the same keys as en', () => {
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort());
  });

  it.each(LOCALES)('%s has no empty translations', async (locale) => {
    const messages = await loadMessages(locale);
    for (const [key, value] of Object.entries(messages)) {
      expect(value.trim(), key).not.toBe('');
    }
  });

  it('bn keeps every {placeholder} of en', () => {
    for (const key of Object.keys(en) as MessageKey[]) {
      expect(placeholders(bn[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('bn text is actually Bangla (not copied English), except brand names', () => {
    const notTranslated = (Object.keys(en) as MessageKey[]).filter(
      (k) => bn[k] === en[k] && k !== 'app.name',
    );
    expect(notTranslated).toEqual([]);
  });

  it('uses flat, dotted, lower-camel keys', () => {
    for (const key of Object.keys(en))
      expect(key).toMatch(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/);
  });
});

describe('negotiateLocale', () => {
  it.each([
    [{ cookie: 'bn' }, 'bn'],
    [{ cookie: 'en', acceptLanguage: 'bn' }, 'en'], // explicit choice wins
    [{ cookie: 'fr', acceptLanguage: 'bn-BD,en;q=0.8' }, 'bn'], // invalid cookie ignored
    [{ acceptLanguage: 'bn' }, 'bn'],
    [{ acceptLanguage: 'BN-IN' }, 'bn'],
    [{ acceptLanguage: 'en-US,bn;q=0.5' }, 'en'], // first preference only
    [{ acceptLanguage: 'fr' }, 'en'],
    [{ acceptLanguage: '' }, 'en'],
    [{}, 'en'],
    [{ cookie: null, acceptLanguage: null }, 'en'],
  ] as const)('%j → %s', (input, expected) => {
    expect(negotiateLocale(input)).toBe(expected);
  });

  it('isLocale only accepts supported languages', () => {
    expect(isLocale('bn')).toBe(true);
    expect(isLocale('BN')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });

  it('names each language in its own script', () => {
    expect(LOCALE_NAMES).toEqual({ en: 'English', bn: 'বাংলা' });
  });
});

describe('createTranslator', () => {
  it('translates and interpolates', () => {
    const t = createTranslator('bn', bn);
    expect(t('home.currentLanguage', { language: 'বাংলা' })).toBe('বর্তমান ভাষা: বাংলা');
  });

  it('falls back to English for a missing or empty key and reports it', () => {
    const onMissing = vi.fn();
    const t = createTranslator('bn', { 'home.title': '' }, { onMissing });
    expect(t('home.title')).toBe(en['home.title']);
    expect(t('state.loading')).toBe(en['state.loading']);
    expect(onMissing).toHaveBeenCalledWith('home.title', 'bn');
    expect(onMissing).toHaveBeenCalledTimes(2);
  });

  it('falls back to the key itself if even English lacks it', () => {
    const t = createTranslator('en', {});
    expect(t('no.such.key' as MessageKey)).toBe('no.such.key');
  });

  it('getTranslator loads and translates in one call', async () => {
    const t = await getTranslator('bn');
    expect(t('state.error.retry')).toBe('আবার চেষ্টা করুন');
  });
});

describe('interpolate', () => {
  it.each([
    ['Hello {name}', { name: 'Rahim' }, 'Hello Rahim'],
    ['{a} and {a}', { a: 1 }, '1 and 1'],
    ['Missing {x}', { y: 1 }, 'Missing {x}'],
    ['No vars {x}', undefined, 'No vars {x}'],
    ['Zero {n}', { n: 0 }, 'Zero 0'],
    ['Proto {toString}', {}, 'Proto {toString}'],
  ])('%j with %j → %j', (template, vars, expected) => {
    expect(interpolate(template, vars)).toBe(expected);
  });
});
