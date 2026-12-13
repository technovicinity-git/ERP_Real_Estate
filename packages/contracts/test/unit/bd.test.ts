import { describe, expect, it } from 'vitest';

import {
  BdLoadStandardResponseSchema,
  BdOverviewSchema,
  DUE_TYPES,
  ENTERED_DUE_TYPES,
  ScheduleRowInputSchema,
} from '../../src/index.js';

describe('BD compliance contracts (P8-01, P8-03)', () => {
  it('the overview carries the open deductions per kind', () => {
    const open = { count: 2, amount: '15750.00', oldest: '2026-12-01' };
    expect(
      BdOverviewSchema.parse({
        vatRates: 6,
        propertyRates: 5,
        withholdingRates: 11,
        profiles: 1,
        propertyVat: 'added',
        open: { vds: open, tds: { count: 0, amount: '0.00', oldest: null } },
      }).open.vds.amount,
    ).toBe('15750.00');
    expect(() =>
      BdOverviewSchema.parse({
        vatRates: 0,
        propertyRates: 0,
        withholdingRates: 0,
        profiles: 0,
        propertyVat: 'included',
        open: { vds: open, tds: open },
      }),
    ).toThrow();
    expect(BdLoadStandardResponseSchema.parse({ vat: ['VAT-15'], withholding: [] }).vat).toEqual([
      'VAT-15',
    ]);
  });

  it('VAT dues are the system’s: a schedule row can’t be entered as VAT', () => {
    expect(DUE_TYPES).toContain('vat');
    expect(ENTERED_DUE_TYPES).not.toContain('vat');
    expect(
      ScheduleRowInputSchema.safeParse({ dueType: 'vat', dueDate: '2026-12-01', amount: '100' })
        .success,
    ).toBe(false);
  });
});
