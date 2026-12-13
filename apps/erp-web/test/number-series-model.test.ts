// P1-09: pure helpers of the Number series screen.
import { FISCAL_YEAR_LABEL_OPTIONS } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import { fiscalYearLabel, parseBusinessDate } from '../../../packages/core-numbering/src/format';
import { FY_EXAMPLES, insertToken, problemKey } from '../src/features/admin/number-series/model';

describe('number series screen helpers', () => {
  it('inserts a token at the caret, replacing a selection, or appends', () => {
    expect(insertToken('MR--{###}', '{FY}', 3, 3)).toEqual({ value: 'MR-{FY}-{###}', caret: 7 });
    expect(insertToken('MR-XX-{###}', '{BR}', 3, 5)).toEqual({ value: 'MR-{BR}-{###}', caret: 7 });
    expect(insertToken('MR-', '{#####}', null, null)).toEqual({ value: 'MR-{#####}', caret: 10 });
  });

  it('maps every format problem to a message, unknown ones to a generic one', () => {
    for (const code of [
      'empty',
      'too_long',
      'invalid_character',
      'unknown_token',
      'counter_missing',
      'counter_repeated',
      'counter_width',
      'period_missing',
      'branch_missing',
      'unknown_document_type',
    ]) {
      const camel = code.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      expect(problemKey({ code })).toBe(`admin.numbering.problem.${camel}`);
    }
    expect(problemKey({ code: 'something_new' })).toBe('admin.numbering.problem.invalid');
  });

  it('shows the {FY} examples the engine really prints', () => {
    const date = parseBusinessDate('2026-12-04');
    for (const style of FISCAL_YEAR_LABEL_OPTIONS) {
      expect(FY_EXAMPLES[style]).toBe(fiscalYearLabel(date, 7, style));
    }
  });
});
