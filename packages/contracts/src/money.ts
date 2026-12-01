// Money & decimal helpers (AGENTS.md §3 rule 5, docs/11-CODING-STANDARDS.md §1).
// Never use JS `number` for money: values travel as strings ("125000.00", 07 §1) and are
// computed with Decimal. No function here accepts `number`, so floats fail at compile time.
// Named import: decimal.d.ts is a CommonJS-style declaration, so under NodeNext the
// default import resolves to the module namespace, not the class.
import { Decimal as DecimalJs } from 'decimal.js';
import { z } from 'zod';

import { AppError } from './errors.js';

/**
 * Private Decimal constructor: 40 significant digits, half-up rounding (away from zero
 * on .5 — the standard commercial rule), and no exponent notation in `toString()`.
 * A clone keeps decimal.js's global defaults untouched for any other code.
 */
export const Decimal = DecimalJs.clone({
  precision: 40,
  rounding: DecimalJs.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});
export type Decimal = DecimalJs;

export type MoneyInput = string | DecimalJs;

/** Default number of decimals for money (BDT and most currencies). */
export const MONEY_SCALE = 2;

const PLAIN_DECIMAL = /^-?\d+(\.\d+)?$/;

/** Parses a money/decimal value. Rejects exponents, spaces, `+`, `NaN`, `Infinity`. */
export function money(value: MoneyInput): Decimal {
  if (typeof value !== 'string') {
    if (!value.isFinite()) throw invalid(value.toString());
    return new Decimal(value);
  }
  if (!PLAIN_DECIMAL.test(value)) throw invalid(value);
  return new Decimal(value);
}

/** Rounds half-up to `scale` decimals (default 2). */
export function roundMoney(value: MoneyInput, scale: number = MONEY_SCALE): Decimal {
  return money(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}

/** Rounds half-up to a multiple of `step`, e.g. nearest 100 for installment amounts. */
export function roundToIncrement(value: MoneyInput, step: MoneyInput): Decimal {
  const increment = money(step);
  if (!increment.greaterThan(0)) {
    throw new AppError(
      'BAD_REQUEST',
      `Rounding step must be positive, got "${increment.toString()}"`,
    );
  }
  return money(value)
    .dividedBy(increment)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .times(increment);
}

/** Exact sum of money values. */
export function sumMoney(values: Iterable<MoneyInput>): Decimal {
  let total = new Decimal(0);
  for (const value of values) total = total.plus(money(value));
  return total;
}

/** API/DB string form, always with `scale` decimals: `"125000.00"`. Never `"-0.00"`. */
export function toMoneyString(value: MoneyInput, scale: number = MONEY_SCALE): string {
  const rounded = roundMoney(value, scale);
  return (rounded.isZero() ? rounded.abs() : rounded).toFixed(scale);
}

export function isZero(value: MoneyInput): boolean {
  return money(value).isZero();
}

function invalid(raw: string): AppError {
  return new AppError('VALIDATION_FAILED', `"${raw}" is not a valid decimal number`, {
    details: [{ path: '', code: 'invalid_decimal', message: 'Must be a plain decimal number' }],
  });
}

/**
 * Zod schema for a decimal string matching a Postgres `numeric(precision, scale)` column:
 * optional `-`, at most `precision - scale` integer digits (no leading zeros) and at most
 * `scale` decimals. The value stays a string; convert with `money()` when computing.
 */
export function decimalString({ precision, scale }: { precision: number; scale: number }) {
  const intDigits = precision - scale;
  const fraction = scale > 0 ? `(\\.\\d{1,${scale}})?` : '';
  const pattern = new RegExp(`^-?(0|[1-9]\\d{0,${intDigits - 1}})${fraction}$`);
  return z
    .string()
    .regex(
      pattern,
      `Must be a decimal with at most ${intDigits} digits before and ${scale} after the point`,
    );
}

/** Money: `numeric(18,2)`. */
export const MoneyString = decimalString({ precision: 18, scale: 2 });
/** Exchange/tax rates: `numeric(18,6)`. */
export const RateString = decimalString({ precision: 18, scale: 6 });
/** Quantities: `numeric(18,4)`. */
export const QuantityString = decimalString({ precision: 18, scale: 4 });
