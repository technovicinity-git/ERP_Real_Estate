import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/errors.js';
import {
  Decimal,
  decimalString,
  isZero,
  money,
  MoneyString,
  QuantityString,
  RateString,
  roundMoney,
  roundToIncrement,
  sumMoney,
  toMoneyString,
} from '../../src/money.js';

describe('roundMoney — half-up (away from zero on .5)', () => {
  it.each([
    ['10.125', '10.13'],
    ['10.124', '10.12'],
    ['10.135', '10.14'], // half-even would give 10.14 too; 10.125 is the distinguishing case
    ['-10.125', '-10.13'],
    ['-10.124', '-10.12'],
    ['0.005', '0.01'],
    ['-0.005', '-0.01'],
    ['2.5', '2.50'],
    ['125000', '125000.00'],
  ])('%s → %s', (input, expected) => {
    expect(roundMoney(input).toFixed(2)).toBe(expected);
  });

  it('rounds to a custom scale (rates, 6 decimals)', () => {
    expect(roundMoney('0.12345675', 6).toString()).toBe('0.123457');
    expect(roundMoney('117.5', 0).toString()).toBe('118');
  });

  it('accepts Decimal input', () => {
    expect(roundMoney(new Decimal('1.005')).toString()).toBe('1.01');
  });
});

describe('exact arithmetic (no float errors)', () => {
  it('0.1 + 0.2 is exactly 0.30', () => {
    expect(toMoneyString(sumMoney(['0.1', '0.2']))).toBe('0.30');
  });

  it('sums 10,000 small amounts exactly', () => {
    expect(sumMoney(Array.from({ length: 10_000 }, () => '0.01')).toString()).toBe('100');
  });

  it('handles the largest numeric(18,2) value without loss', () => {
    expect(toMoneyString(sumMoney(['9999999999999999.98', '0.01']))).toBe('9999999999999999.99');
  });

  it('sums an empty list to zero', () => {
    expect(sumMoney([]).isZero()).toBe(true);
  });

  it('does not change decimal.js global settings', async () => {
    const { Decimal: Global } = await import('decimal.js');
    expect(Global.rounding).toBe(Global.ROUND_HALF_UP);
    expect(Global.precision).toBe(20);
    expect(Decimal.precision).toBe(40);
  });
});

describe('roundToIncrement', () => {
  it.each([
    ['208333.33', '100', '208300'],
    ['208350', '100', '208400'],
    ['-208350', '100', '-208400'],
    ['12.34', '0.05', '12.35'],
  ])('%s to nearest %s → %s', (value, step, expected) => {
    expect(roundToIncrement(value, step).toString()).toBe(expected);
  });

  it.each(['0', '-100'])('rejects a non-positive step (%s)', (step) => {
    expect(() => roundToIncrement('100', step)).toThrow(AppError);
  });
});

describe('toMoneyString', () => {
  it.each([
    ['125000', '125000.00'],
    ['1.5', '1.50'],
    ['-0.001', '0.00'],
    ['-0', '0.00'],
    ['-12.345', '-12.35'],
  ])('%s → %s', (input, expected) => {
    expect(toMoneyString(input)).toBe(expected);
  });

  it('never uses exponent notation', () => {
    expect(toMoneyString('0.0000001')).toBe('0.00');
    expect(toMoneyString('100000000000000000000')).toBe('100000000000000000000.00');
  });

  it('supports other scales', () => {
    expect(toMoneyString('1.23456', 4)).toBe('1.2346');
  });
});

describe('money() parsing', () => {
  it.each(['0', '-1', '125000.00', '0.000001', '007'])('accepts %s', (input) => {
    expect(() => money(input)).not.toThrow();
  });

  it.each(['', 'abc', '1e5', '1E5', ' 1', '1 ', '+1', '1.', '.5', '1,000', 'NaN', 'Infinity'])(
    'rejects %j with VALIDATION_FAILED',
    (input) => {
      const error = (() => {
        try {
          money(input);
        } catch (e) {
          return e;
        }
        return null;
      })();
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('VALIDATION_FAILED');
    },
  );

  it('rejects non-finite Decimal input', () => {
    expect(() => money(new Decimal(Infinity))).toThrow(AppError);
    expect(() => money(new Decimal(NaN))).toThrow(AppError);
  });

  it('isZero', () => {
    expect(isZero('0.00')).toBe(true);
    expect(isZero('0.01')).toBe(false);
  });
});

describe('decimal string schemas (numeric columns)', () => {
  it.each(['0', '0.5', '125000.00', '-1.25', '9999999999999999.99'])(
    'MoneyString accepts %s',
    (v) => {
      expect(MoneyString.safeParse(v).success).toBe(true);
    },
  );

  it.each([
    '10000000000000000.00', // 17 integer digits > 16
    '1.234', // 3 decimals
    '01.00', // leading zero
    '1e5',
    '',
    '1.',
    '-',
  ])('MoneyString rejects %j', (v) => {
    expect(MoneyString.safeParse(v).success).toBe(false);
  });

  it('MoneyString rejects numbers (money is always a string on the wire)', () => {
    expect(MoneyString.safeParse(125000).success).toBe(false);
  });

  it('RateString allows 6 decimals, QuantityString 4', () => {
    expect(RateString.safeParse('117.123456').success).toBe(true);
    expect(RateString.safeParse('117.1234567').success).toBe(false);
    expect(QuantityString.safeParse('12.3456').success).toBe(true);
    expect(QuantityString.safeParse('12.34567').success).toBe(false);
  });

  it('supports scale 0 (integers only)', () => {
    const Int = decimalString({ precision: 5, scale: 0 });
    expect(Int.safeParse('99999').success).toBe(true);
    expect(Int.safeParse('100000').success).toBe(false);
    expect(Int.safeParse('1.5').success).toBe(false);
  });
});
