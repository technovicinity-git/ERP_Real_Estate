// Pure posting rules (08-MODULES/accounting.md §3, P4-02): what makes a voucher postable —
// at least two lines; each line a debit OR a credit (positive, 2 decimals); ledger (not group),
// active accounts of the voucher's company; a party on control accounts (receivable, payable,
// advance); a cost centre where the account asks for one; debits = credits. Money is exact
// (decimal.js through @nexus/contracts), never a JS number. Also fiscal-year/period dates.
import { addDays, addMonths, Decimal, type ErrorDetail, toMoneyString } from '@nexus/contracts';

export interface RuleAccount {
  id: string;
  code: string;
  name: string;
  isGroup: boolean;
  active: boolean;
  control: 'none' | 'receivable' | 'payable' | 'advance';
  requiresCostCenter: boolean;
  cashBank: 'none' | 'cash' | 'bank';
}

export interface DraftLine {
  accountId: string;
  partyId?: string | null | undefined;
  costCenterId?: string | null | undefined;
  debit?: string | null | undefined;
  credit?: string | null | undefined;
  narration?: string | null | undefined;
  /** A cheque on a bank line registers it in the cheque register when posted (P4-04). */
  chequeNo?: string | null | undefined;
  chequeDate?: string | null | undefined;
}

export type VoucherType =
  'journal' | 'payment' | 'receipt' | 'contra' | 'debit_note' | 'credit_note' | 'opening';

export const VOUCHER_TYPES: readonly VoucherType[] = [
  'journal',
  'payment',
  'receipt',
  'contra',
  'debit_note',
  'credit_note',
  'opening',
];

/** Document type (number series) of each voucher type (manifest `documentTypes`). */
export const DOC_TYPE_OF: Record<VoucherType, string> = {
  journal: 'acc.journal',
  payment: 'acc.payment',
  receipt: 'acc.receipt',
  contra: 'acc.contra',
  debit_note: 'acc.debit_note',
  credit_note: 'acc.credit_note',
  opening: 'acc.opening',
};

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

const amount = (v: string | null | undefined): Decimal | null => {
  if (v === null || v === undefined || v === '') return null;
  return MONEY.test(v) ? new Decimal(v) : new Decimal(NaN);
};

export interface CheckedVoucher {
  problems: ErrorDetail[];
  totalDebit: string;
  totalCredit: string;
  /** Debit − credit (positive = more debit). */
  difference: string;
}

/**
 * Checks the lines of a voucher. `balanced: false` (drafts) skips only the debit = credit
 * rule, so a draft can be saved half-done but every line is still sane.
 */
export function checkVoucher(
  type: VoucherType,
  lines: readonly DraftLine[],
  accounts: ReadonlyMap<string, RuleAccount>,
  options: { balanced: boolean } = { balanced: true },
): CheckedVoucher {
  const problems: ErrorDetail[] = [];
  const add = (path: string, code: string, message: string) =>
    problems.push({ path, code, message });
  let debit = new Decimal(0);
  let credit = new Decimal(0);
  if (options.balanced && lines.length < 2)
    add('lines', 'too_few_lines', 'A voucher needs at least two lines');
  lines.forEach((line, i) => {
    const at = `lines[${i}]`;
    const d = amount(line.debit);
    const c = amount(line.credit);
    if ((d && d.isNaN()) || (c && c.isNaN())) {
      add(
        `${at}.${d?.isNaN() ? 'debit' : 'credit'}`,
        'invalid_amount',
        'Use an amount like 1250.50',
      );
      return;
    }
    const dz = !d || d.isZero();
    const cz = !c || c.isZero();
    if (dz === cz) {
      add(`${at}.debit`, 'one_side', 'Enter a debit or a credit on each line, not both');
    }
    if (d) debit = debit.plus(d);
    if (c) credit = credit.plus(c);
    const account = accounts.get(line.accountId);
    if (!account) {
      add(`${at}.account_id`, 'unknown_account', 'No such account in this company');
      return;
    }
    if (account.isGroup) {
      add(
        `${at}.account_id`,
        'group_account',
        `${account.code} ${account.name} is a group: choose a ledger account`,
      );
    }
    if (!account.active) add(`${at}.account_id`, 'inactive_account', `${account.code} is inactive`);
    if (account.control !== 'none' && !line.partyId) {
      add(`${at}.party_id`, 'party_required', `${account.code} ${account.name} needs a party`);
    }
    if (account.requiresCostCenter && !line.costCenterId) {
      add(
        `${at}.cost_center_id`,
        'cost_center_required',
        `${account.code} ${account.name} needs a cost centre`,
      );
    }
    if (type === 'contra' && account.cashBank === 'none') {
      add(
        `${at}.account_id`,
        'contra_cash_bank',
        'Contra vouchers move money between cash and bank accounts only',
      );
    }
  });
  const difference = debit.minus(credit);
  if (options.balanced && !difference.isZero()) {
    const side = difference.isPositive() ? 'Dr' : 'Cr';
    add(
      'lines',
      'unbalanced',
      `Debits and credits must be equal (difference ${toMoneyString(difference.abs())} ${side})`,
    );
  }
  if (options.balanced && debit.isZero() && lines.length >= 2) {
    add('lines', 'zero_voucher', 'The voucher has no amount');
  }
  return {
    problems,
    totalDebit: toMoneyString(debit),
    totalCredit: toMoneyString(credit),
    difference: toMoneyString(difference),
  };
}

/** Base-currency amount (rate per voucher), rounded half-up to 2 decimals. */
export function toBase(value: string, rate: string): string {
  return toMoneyString(new Decimal(value).times(rate));
}

/**
 * Base amounts of all lines whose debits and credits still balance after rounding: the
 * rounding difference goes to the largest line of the smaller side (a foreign-currency
 * voucher must not fail the ledger's balance check over 0.01).
 */
export function baseAmounts(
  lines: readonly { debit: string; credit: string }[],
  rate: string,
): { debit: string; credit: string }[] {
  const out = lines.map((l) => ({ debit: toBase(l.debit, rate), credit: toBase(l.credit, rate) }));
  const d = out.reduce((s, l) => s.plus(l.debit), new Decimal(0));
  const c = out.reduce((s, l) => s.plus(l.credit), new Decimal(0));
  const diff = d.minus(c);
  if (diff.isZero()) return out;
  const side: 'debit' | 'credit' = diff.isPositive() ? 'credit' : 'debit';
  let best = -1;
  out.forEach((l, i) => {
    if (new Decimal(l[side]).isZero()) return;
    if (best < 0 || new Decimal(l[side]).greaterThan(out[best]![side])) best = i;
  });
  if (best >= 0) out[best]![side] = toMoneyString(new Decimal(out[best]![side]).plus(diff.abs()));
  return out;
}

// ---------------------------------------------------------------- fiscal years

export interface PlannedPeriod {
  periodNo: number;
  name: string;
  startDate: string;
  endDate: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Start of the fiscal year containing `date` for a company whose year starts in `startMonth`. */
export function fiscalYearStartFor(date: string, startMonth: number): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const year = m >= startMonth ? y : y - 1;
  return `${year}-${String(startMonth).padStart(2, '0')}-01`;
}

/** A fiscal year of 12 monthly periods from `start` (`YYYY-MM-01`). */
export function planFiscalYear(start: string): {
  name: string;
  startDate: string;
  endDate: string;
  periods: PlannedPeriod[];
} {
  if (!/^\d{4}-\d{2}-01$/.test(start))
    throw new Error('A fiscal year starts on the 1st of a month');
  const periods: PlannedPeriod[] = [];
  for (let i = 0; i < 12; i++) {
    const s = addMonths(start, i);
    const e = addDays(addMonths(start, i + 1), -1);
    const [y, m] = s.split('-').map(Number) as [number, number];
    periods.push({ periodNo: i + 1, name: `${MONTHS[m - 1]} ${y}`, startDate: s, endDate: e });
  }
  const endDate = periods[11]!.endDate;
  const y1 = Number(start.slice(0, 4));
  const y2 = Number(endDate.slice(0, 4));
  return {
    name: y1 === y2 ? String(y1) : `${y1}-${String(y2).slice(2)}`,
    startDate: start,
    endDate,
    periods,
  };
}
