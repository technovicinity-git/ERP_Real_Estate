// The Bangla review round trip (scripts/review.mjs): CSV out, corrections back in.
import { describe, expect, it } from 'vitest';

import { applyReview, parseCsv, toCsv } from '../../scripts/review.mjs';

const en = { 'a.title': 'Money receipt {no}', 'a.help': 'Saved.' };
const bn = { 'a.title': 'মানি রিসিপ্ট {no}', 'a.help': 'সংরক্ষিত।' };
const HEAD = ['key', 'English', 'Bangla', 'Bangla (corrected)', 'Comment'];

describe('review CSV', () => {
  it('round-trips commas, quotes and line breaks, with a BOM for spreadsheets', () => {
    const rows = [HEAD, ['a.title', 'Say "hi", then\nleave', 'বলুন, "হাই"', '', '']];
    const csv = toCsv(rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(parseCsv(csv)).toEqual(rows);
  });

  it('applies corrected Bangla and leaves empty cells alone', () => {
    const r = applyReview(
      [HEAD, ['a.title', '', '', 'মানি রিসিট {no}', ''], ['a.help', '', '', '', '']],
      en,
      bn,
    );
    expect(r.errors).toEqual([]);
    expect(r.changes).toEqual([['a.title', 'মানি রিসিট {no}']]);
    expect(r.next).toEqual({ ...bn, 'a.title': 'মানি রিসিট {no}' });
  });

  it('changes nothing when a row is wrong (unknown key, placeholders)', () => {
    const r = applyReview(
      [HEAD, ['a.title', '', '', 'মানি রিসিট', ''], ['x.y', '', '', 'কিছু', '']],
      en,
      bn,
    );
    expect(r.next).toBeUndefined();
    expect(r.errors).toEqual([
      'Row 2 (a.title): placeholders {} — English has {no}.',
      'Row 3: unknown key "x.y".',
    ]);
  });

  it('needs the key and correction columns', () => {
    expect(applyReview([['id', 'text']], en, bn).errors).toHaveLength(1);
  });
});
