// P6-05 posting rules: count differences, value at the average, and the journals of issues,
// transfers, adjustments and counts.
import { describe, expect, it } from 'vitest';

import {
  adjustmentJournal,
  countDifference,
  issueJournal,
  transferJournal,
} from '../src/movement-rules.js';
import { valueAtAverage } from '../src/valuation.js';

describe('countDifference', () => {
  it('counted − held, 4 dp; null while not counted', () => {
    expect(countDifference('1000', '980')).toBe('-20.0000');
    expect(countDifference(null, '5')).toBe('5.0000');
    expect(countDifference('12.5', '12.5')).toBe('0.0000');
    expect(countDifference('10', null)).toBeNull();
    expect(countDifference('10', '')).toBeNull();
  });
});

describe('valueAtAverage', () => {
  it('values at the balance’s average to the paisa', () => {
    // 1,500 kg for 1,43,250 → 95.50
    expect(valueAtAverage({ qty: '1500', value: '143250' }, '10')).toBe('955.00');
    // 3 kg of 7 for 100 → 42.857… → 42.86
    expect(valueAtAverage({ qty: '7', value: '100' }, '3')).toBe('42.86');
  });

  it('nothing on hand has no average', () => {
    expect(() => valueAtAverage({ qty: '0', value: '0' }, '1')).toThrow(
      expect.objectContaining({ rule: 'rate_required' }),
    );
  });
});

describe('issueJournal', () => {
  it('Dr project WIP on the project / Cr inventory on the warehouse', () => {
    expect(
      issueJournal({
        accounts: { stock: 'INV', wip: 'WIP' },
        warehouseCostCenterId: 'store',
        projectCostCenterId: 'gul',
        value: '5500',
        narration: 'SI-1',
      }),
    ).toEqual([
      { accountId: 'WIP', costCenterId: 'gul', debit: '5500.00', narration: 'SI-1' },
      { accountId: 'INV', costCenterId: 'store', credit: '5500.00', narration: 'SI-1' },
    ]);
  });

  it('nothing for a zero value', () => {
    const base = { accounts: { stock: 'I', wip: 'W' }, narration: '' };
    expect(
      issueJournal({ ...base, warehouseCostCenterId: 'a', projectCostCenterId: 'b', value: '0' }),
    ).toEqual([]);
  });
});

describe('transferJournal', () => {
  it('moves inventory between cost centres', () => {
    expect(
      transferJournal({
        stockAccount: 'INV',
        fromCostCenterId: 'store',
        toCostCenterId: 'gul',
        value: '47750',
        narration: 'ST-1',
      }),
    ).toEqual([
      { accountId: 'INV', costCenterId: 'gul', debit: '47750.00', narration: 'ST-1' },
      { accountId: 'INV', costCenterId: 'store', credit: '47750.00', narration: 'ST-1' },
    ]);
  });

  it('nothing on the same cost centre', () => {
    expect(
      transferJournal({
        stockAccount: 'INV',
        fromCostCenterId: 'store',
        toCostCenterId: 'store',
        value: '11000',
        narration: '',
      }),
    ).toEqual([]);
  });
});

describe('adjustmentJournal', () => {
  const accounts = { stock: 'INV', adjustment: 'ADJ' };
  it('a net shortage is a debit to the adjustment account', () => {
    expect(
      adjustmentJournal({
        accounts,
        costCenterId: 'store',
        valueIn: '955',
        valueOut: '1100',
        narration: 'ADJ-1',
      }),
    ).toEqual([
      { accountId: 'ADJ', costCenterId: 'store', debit: '145.00', narration: 'ADJ-1' },
      { accountId: 'INV', costCenterId: 'store', credit: '145.00', narration: 'ADJ-1' },
    ]);
  });

  it('a net excess is a credit to it; equal in and out posts nothing', () => {
    expect(
      adjustmentJournal({
        accounts,
        costCenterId: 'store',
        valueIn: '500',
        valueOut: '220',
        narration: 'SC-1',
      }),
    ).toEqual([
      { accountId: 'INV', costCenterId: 'store', debit: '280.00', narration: 'SC-1' },
      { accountId: 'ADJ', costCenterId: 'store', credit: '280.00', narration: 'SC-1' },
    ]);
    expect(
      adjustmentJournal({
        accounts,
        costCenterId: 's',
        valueIn: '10',
        valueOut: '10',
        narration: '',
      }),
    ).toEqual([]);
  });
});
