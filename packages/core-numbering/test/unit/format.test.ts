import { RESET_POLICY_VALUES } from '@nexus/core-metadata';
import { FISCAL_YEAR_LABELS as DB_FY_LABELS, RESET_POLICIES as DB_POLICIES } from '@nexus/db';
import { describe, expect, it } from 'vitest';

import {
  businessToday,
  draftLabel,
  FISCAL_YEAR_LABELS,
  fiscalYearLabel,
  fiscalYearStartYear,
  formatTokens,
  MissingTokenValueError,
  parseBusinessDate,
  periodKey,
  type RenderContext,
  renderNumber,
  RESET_POLICIES,
  type ResetPolicy,
  validateFormat,
} from '../../src/format.js';

const d = parseBusinessDate;
const codes = (format: string, resetPolicy: ResetPolicy = 'never', branchSpecific = false) =>
  validateFormat(format, { resetPolicy, branchSpecific }).map((e) => e.code);

describe('validateFormat', () => {
  it('accepts the documented example and plain formats', () => {
    expect(
      validateFormat('INV-{BR}-{FY}-{#####}', {
        resetPolicy: 'fiscal_yearly',
        branchSpecific: true,
      }),
    ).toEqual([]);
    expect(codes('MR/{CO}/{###}')).toEqual([]);
    expect(codes('{PREFIX}{############}')).toEqual([]);
  });

  it('needs exactly one counter of 3–12 digits', () => {
    expect(codes('MR-{CO}')).toEqual(['counter_missing']);
    expect(codes('{###}-{###}')).toEqual(['counter_repeated']);
    expect(codes('MR-{##}')).toEqual(['counter_width']);
    expect(codes('MR-{#############}')).toEqual(['counter_width']);
  });

  it('refuses unknown tokens, odd characters, empty and too long formats', () => {
    expect(
      validateFormat('MR-{XX}-{###}', { resetPolicy: 'never', branchSpecific: false }),
    ).toEqual([{ code: 'unknown_token', value: '{XX}' }]);
    expect(codes('MR {###}')).toEqual(['invalid_character']);
    expect(codes('MR-{###')).toEqual(['invalid_character', 'counter_missing']);
    expect(codes('<b>{###}')).toEqual(['invalid_character']);
    expect(codes('   ')).toEqual(['empty']);
    expect(codes(`${'A'.repeat(60)}{#####}`)).toEqual(['too_long']);
  });

  it('requires the reset period to be printed, so a reset never repeats a number', () => {
    expect(codes('MR-{#####}', 'yearly')).toEqual(['period_missing']);
    expect(codes('MR-{YY}-{#####}', 'yearly')).toEqual([]);
    expect(codes('MR-{YYYY}-{#####}', 'fiscal_yearly')).toEqual(['period_missing']);
    expect(codes('MR-{FY}-{#####}', 'fiscal_yearly')).toEqual([]);
    expect(codes('MR-{MM}-{#####}', 'monthly')).toEqual(['period_missing']);
    expect(codes('MR-{YYYY}-{#####}', 'monthly')).toEqual(['period_missing']);
    expect(codes('MR-{YYYY}{MM}-{#####}', 'monthly')).toEqual([]);
    expect(codes('MR-{#####}', 'never')).toEqual([]);
  });

  it('requires {BR} in a branch series', () => {
    expect(codes('MR-{#####}', 'never', true)).toEqual(['branch_missing']);
    expect(codes('MR-{BR}-{#####}', 'never', true)).toEqual([]);
  });

  it('lists the tokens a format uses', () => {
    expect([...formatTokens('{PREFIX}-{BR}-{PRJ}-{####}')]).toEqual(['PREFIX', 'BR', 'PRJ']);
  });
});

describe('dates and fiscal years', () => {
  it('parses business dates strictly', () => {
    expect(d('2026-12-04')).toEqual({ year: 2026, month: 12, day: 4 });
    expect(() => d('2026-02-30')).toThrow(RangeError);
    expect(() => d('04/12/2026')).toThrow(RangeError);
  });

  it("uses Dhaka's date near UTC midnight", () => {
    // 2026-06-30 18:30 UTC = 2026-07-01 00:30 in Dhaka (UTC+6): the new fiscal year.
    expect(businessToday(new Date('2026-06-30T18:30:00Z'))).toBe('2026-07-01');
    expect(businessToday(new Date('2026-06-30T17:59:00Z'))).toBe('2026-06-30');
  });

  it('switches fiscal year on the start month (July by default)', () => {
    expect(fiscalYearStartYear(d('2026-06-30'), 7)).toBe(2025);
    expect(fiscalYearStartYear(d('2026-07-01'), 7)).toBe(2026);
    expect(fiscalYearStartYear(d('2027-03-15'), 4)).toBe(2026);
    expect(fiscalYearStartYear(d('2027-04-01'), 4)).toBe(2027);
    expect(fiscalYearStartYear(d('2026-01-01'), 1)).toBe(2026);
  });

  it('prints {FY} in every company style', () => {
    const date = d('2026-12-04');
    const labels = FISCAL_YEAR_LABELS.map((s) => fiscalYearLabel(date, 7, s));
    expect(labels).toEqual(['2026-27', '2026-2027', '2627', 'FY27', '2026']);
    // Century turn and a calendar fiscal year.
    expect(fiscalYearLabel(d('2099-08-01'), 7, 'long')).toBe('2099-00');
    expect(FISCAL_YEAR_LABELS.map((s) => fiscalYearLabel(date, 1, s))).toEqual([
      '2026',
      '2026',
      '26',
      'FY26',
      '2026',
    ]);
  });

  it('derives the counter period independent of the display style', () => {
    expect(periodKey('never', d('2026-12-04'), 7)).toBe('all');
    expect(periodKey('yearly', d('2026-12-04'), 7)).toBe('2026');
    expect(periodKey('fiscal_yearly', d('2026-12-04'), 7)).toBe('FY2026');
    expect(periodKey('fiscal_yearly', d('2026-06-30'), 7)).toBe('FY2025');
    expect(periodKey('monthly', d('2026-03-09'), 7)).toBe('2026-03');
  });
});

describe('renderNumber', () => {
  const ctx: RenderContext = {
    prefix: 'MR',
    companyCode: 'NX',
    branchCode: 'DHK',
    projectCode: 'GRN',
    fiscalYearStart: 7,
    fiscalYearLabel: 'long',
    date: d('2026-12-04'),
    value: 1,
  };

  it('renders every token', () => {
    expect(renderNumber('{PREFIX}-{BR}-{FY}-{#####}', ctx)).toBe('MR-DHK-2026-27-00001');
    expect(renderNumber('{CO}/{PRJ}/{YYYY}{MM}/{YY}/{###}', { ...ctx, value: 42 })).toBe(
      'NX/GRN/202612/26/042',
    );
  });

  it('grows past the padding instead of wrapping', () => {
    expect(renderNumber('{###}', { ...ctx, value: 1234 })).toBe('1234');
  });

  it('fails when {BR}/{PRJ} has no value', () => {
    expect(() => renderNumber('{BR}-{###}', { ...ctx, branchCode: null })).toThrow(
      MissingTokenValueError,
    );
    expect(() => renderNumber('{PRJ}-{###}', { ...ctx, projectCode: null })).toThrow(
      MissingTokenValueError,
    );
  });

  it('labels drafts', () => {
    expect(draftLabel(123)).toBe('DRAFT-000123');
  });
});

it('keeps its lists in step with the database checks and the manifest schema', () => {
  expect(RESET_POLICIES).toEqual(DB_POLICIES);
  expect(RESET_POLICIES).toEqual(RESET_POLICY_VALUES);
  expect(FISCAL_YEAR_LABELS).toEqual(DB_FY_LABELS);
});
