// Weighted-average stock valuation (08-MODULES/purchase-inventory.md "Valuation", P6-02). Pure
// rules over one warehouse balance of one item; the stock service applies them under a row
// lock. Quantities are kept to 4 decimals in the item's base unit, values to the paisa.
//   - In: the quantity and its value are added; the average is value ÷ quantity.
//   - Out: valued at the current average, rounded to the paisa; the last unit out takes the
//     value that is left, so a balance never keeps value without quantity (no rounding drift).
//   - Never below zero (`insufficient_stock`).
//   - A reversal undoes a move at its own value; when that empties the balance it takes what is
//     left instead, and an in-move whose units are gone can't be undone.
import { AppError, Decimal } from '@nexus/contracts';

export interface Balance {
  /** Base-unit quantity on hand (4 dp). */
  qty: string;
  /** Value on hand (2 dp). */
  value: string;
}

export interface Applied {
  /** Signed quantity of the move (in > 0, out < 0). */
  qty: string;
  /** Signed value of the move. */
  value: string;
  after: Balance;
}

type Num = string | number | Decimal;

const q4 = (v: Num) => new Decimal(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
const m2 = (v: Num) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const qs = (v: Num) => q4(v).toFixed(4);
const ms = (v: Num) => m2(v).toFixed(2);

export const ZERO: Balance = { qty: '0.0000', value: '0.00' };

function rule(code: string, message: string) {
  return new AppError('BUSINESS_RULE', message, { rule: code });
}

/** Average cost per base unit (6 dp for display; 0 when nothing is on hand). */
export function averageCost(b: Balance): string {
  const qty = new Decimal(b.qty);
  return qty.lte(0) ? '0.000000' : new Decimal(b.value).div(qty).toFixed(6);
}

/** Value of `qty` units at `rate` per unit, to the paisa. */
export function lineValue(qty: Num, rate: Num): string {
  return ms(new Decimal(qty).mul(rate));
}

/**
 * Value of `qty` base units at the balance's average cost, to the paisa — what stock found or
 * counted over is taken in at when no rate is given. Nothing on hand has no average
 * (`rate_required`).
 */
export function valueAtAverage(b: Balance, qty: Num): string {
  const onHand = new Decimal(b.qty);
  if (onHand.lte(0))
    throw rule('rate_required', 'Nothing of this item is here to take a rate from: enter the rate');
  return ms(new Decimal(b.value).mul(qty).div(onHand));
}

/** Base-unit quantity of `qty` in a unit worth `factor` base units. */
export function toBase(qty: Num, factor: Num = 1): string {
  const base = q4(new Decimal(qty).mul(factor));
  if (base.lte(0)) throw rule('qty_too_small', 'The quantity is too small for the base unit');
  return base.toFixed(4);
}

/** Receives `qty` units worth `value` into the balance. */
export function applyIn(b: Balance, qty: Num, value: Num): Applied {
  const q = q4(qty);
  const v = m2(value);
  if (q.lte(0)) throw rule('qty_positive', 'The quantity must be more than zero');
  if (v.lt(0)) throw rule('value_negative', 'The value can’t be negative');
  return {
    qty: qs(q),
    value: ms(v),
    after: { qty: qs(q.add(b.qty)), value: ms(v.add(b.value)) },
  };
}

/** Takes `qty` units out at the balance's average cost. */
export function applyOut(b: Balance, qty: Num): Applied {
  const q = q4(qty);
  const onHand = new Decimal(b.qty);
  if (q.lte(0)) throw rule('qty_positive', 'The quantity must be more than zero');
  if (q.gt(onHand))
    throw rule('insufficient_stock', `Only ${qs(onHand)} on hand: ${qs(q)} can’t be taken out`);
  const value = q.eq(onHand) ? new Decimal(b.value) : m2(new Decimal(b.value).mul(q).div(onHand));
  return {
    qty: qs(q.neg()),
    value: ms(value.neg()),
    after: { qty: qs(onHand.minus(q)), value: ms(new Decimal(b.value).minus(value)) },
  };
}

/**
 * Undoes a move (`qty`/`value` signed as stored). An out-move comes back at its value; an
 * in-move goes out at its value — all that is left when it empties the balance, and never more
 * than is on hand (`stock_used`).
 */
export function applyReversal(b: Balance, move: { qty: string; value: string }): Applied {
  const q = new Decimal(move.qty);
  if (q.lt(0)) return applyIn(b, q.neg(), new Decimal(move.value).neg());
  const onHand = new Decimal(b.qty);
  if (q.gt(onHand))
    throw rule(
      'stock_used',
      `Only ${qs(onHand)} of the ${qs(q)} received is left: the move can’t be undone`,
    );
  let value = new Decimal(move.value);
  if (q.eq(onHand) || value.gt(b.value)) value = new Decimal(b.value);
  const after = { qty: qs(onHand.minus(q)), value: ms(new Decimal(b.value).minus(value)) };
  if (new Decimal(after.qty).eq(0)) after.value = '0.00';
  return { qty: qs(q.neg()), value: ms(value.neg()), after };
}
