// Bangla copy checks (P9-12) beyond key parity and placeholders (translate.test.ts): one term
// for one thing (glossary.json), no English-only Bangla message, questions stay questions.
import { describe, expect, it } from 'vitest';

import glossary from '../../glossary.json' with { type: 'json' };
import bn from '../../src/dictionaries/bn.json' with { type: 'json' };
import en from '../../src/dictionaries/en.json' with { type: 'json' };
import type { MessageKey } from '../../src/translate.js';

interface Term {
  en: string;
  bn: string[];
  avoid?: string[];
  except?: string[];
}

const KEYS = Object.keys(en) as MessageKey[];
const TERMS = glossary.terms as Term[];
/** The words of a message: placeholders, <tags> and code (dotted or snake_case names) removed. */
const words = (s: string) =>
  s
    .replace(/\{\w+\}/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\S*\w[._]\w\S*/g, ' ');
const BANGLA = /[ঀ-৿]/;

describe('Bangla terminology (glossary.json)', () => {
  it.each(TERMS.map((t) => [t.en, t] as const))('%s', (_, term) => {
    const re = new RegExp(term.en, 'i');
    const wrong = KEYS.filter(
      (k) =>
        re.test(words(en[k])) &&
        !term.except?.includes(k) &&
        !term.bn.some((b) => bn[k].includes(b)),
    ).map((k) => `${k}: ${en[k]} → ${bn[k]}`);
    expect(wrong, `use ${term.bn.join(' or ')}`).toEqual([]);
  });

  it('no Bangla message uses a spelling the glossary avoids', () => {
    const avoided = TERMS.flatMap((t) => (t.avoid ?? []).map((a) => [a, t.bn[0]] as const));
    const found = KEYS.flatMap((k) =>
      avoided.filter(([a]) => bn[k].includes(a)).map(([a, use]) => `${k}: “${a}” → ${use}`),
    );
    expect(found).toEqual([]);
  });

  it('every exception names a real key', () => {
    for (const t of TERMS) for (const k of t.except ?? []) expect(KEYS, k).toContain(k);
  });
});

describe('Bangla copy', () => {
  it('a message with English words also has Bangla (brand names excepted)', () => {
    const english = KEYS.filter(
      (k) => k !== 'app.name' && /[A-Za-z]{2}/.test(words(bn[k])) && !BANGLA.test(bn[k]),
    );
    expect(english).toEqual([]);
  });

  it('a question stays a question', () => {
    const lost = KEYS.filter((k) => en[k].trim().endsWith('?') && !bn[k].trim().endsWith('?'));
    expect(lost).toEqual([]);
  });

  it('has no stray spaces', () => {
    expect(KEYS.filter((k) => bn[k] !== bn[k].trim() || / {2}/.test(bn[k]))).toEqual([]);
  });
});
