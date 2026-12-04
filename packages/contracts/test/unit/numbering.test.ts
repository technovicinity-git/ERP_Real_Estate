// P1-09: number series API shapes.
import { describe, expect, it } from 'vitest';

import {
  CreateNumberSeriesRequestSchema,
  NumberingSettingsRequestSchema,
  NumberSeriesListResponseSchema,
  PreviewNumberFormatRequestSchema,
  UpdateNumberSeriesRequestSchema,
} from '../../src/numbering.js';

const BRANCH = '0190f5a2-0000-7000-8000-0000000000b1';
const CO = '0190f5a2-0000-7000-8000-0000000000c1';

describe('number series contracts', () => {
  it('create: applies defaults and checks key, format length and start value', () => {
    const parsed = CreateNumberSeriesRequestSchema.parse({
      key: ' mr ',
      name: 'Money receipts',
      docType: 're.money_receipt',
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
    });
    expect(parsed).toMatchObject({ key: 'mr', branchId: null, startValue: 1, active: true });
    const base = { name: 'x', docType: 'x.y', format: '{###}', resetPolicy: 'never' };
    expect(CreateNumberSeriesRequestSchema.safeParse({ ...base, key: 'MR' }).success).toBe(false);
    expect(
      CreateNumberSeriesRequestSchema.safeParse({ ...base, key: 'mr', format: 'x'.repeat(65) })
        .success,
    ).toBe(false);
    expect(
      CreateNumberSeriesRequestSchema.safeParse({ ...base, key: 'mr', startValue: 0 }).success,
    ).toBe(false);
    expect(
      CreateNumberSeriesRequestSchema.safeParse({ ...base, key: 'mr', resetPolicy: 'weekly' })
        .success,
    ).toBe(false);
  });

  it('update needs the version; everything else is optional', () => {
    expect(UpdateNumberSeriesRequestSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(UpdateNumberSeriesRequestSchema.parse({ version: 2, branchId: null })).toEqual({
      version: 2,
      branchId: null,
    });
  });

  it('preview: defaults and a strict date', () => {
    expect(
      PreviewNumberFormatRequestSchema.parse({
        docType: 're.money_receipt',
        format: '{###}',
        resetPolicy: 'never',
      }),
    ).toMatchObject({ branchId: null, startValue: 1 });
    expect(
      PreviewNumberFormatRequestSchema.safeParse({
        docType: 'a.b',
        format: '{###}',
        resetPolicy: 'never',
        date: '04/12/2026',
      }).success,
    ).toBe(false);
  });

  it('settings take a known {FY} style only', () => {
    expect(NumberingSettingsRequestSchema.parse({ fiscalYearLabel: 'compact' })).toEqual({
      fiscalYearLabel: 'compact',
    });
    expect(NumberingSettingsRequestSchema.safeParse({ fiscalYearLabel: 'roman' }).success).toBe(
      false,
    );
  });

  it('the list carries settings and the company’s branches', () => {
    const list = NumberSeriesListResponseSchema.parse({
      items: [],
      settings: { companyId: CO, fiscalYearLabel: 'long', fiscalYearStart: 7 },
      branches: [{ id: BRANCH, code: 'DHK', name: 'Dhaka' }],
    });
    expect(list.branches).toHaveLength(1);
    expect(
      NumberSeriesListResponseSchema.safeParse({
        ...list,
        settings: { ...list.settings, fiscalYearStart: 13 },
      }).success,
    ).toBe(false);
  });
});
