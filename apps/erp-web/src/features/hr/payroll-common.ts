// Shared bits of the payroll screens (P7-05): attention labels, exact money comparisons (the
// amounts are decimal strings; the arithmetic is on whole paisa as BigInt, never JS numbers —
// AGENTS.md §3 rule 5) and the bank advice CSV.
import type { PayrollBankAdviceResponse, PayslipRow } from '@nexus/contracts';
import { type MessageKey, toBanglaDigits } from '@nexus/i18n';
import type { StatCardComparison } from '@nexus/ui';

export const PAYROLL_RUN_ENTITY = 'hr_payroll.payroll_run';
export const PAYSLIP_ENTITY = 'hr_payroll.payslip';
export const PAYSLIP_TEMPLATE = 'hr_payslip';

export type Attention = PayslipRow['attention'][number];
export const ATTENTION: Record<Attention, { label: MessageKey; blocking: boolean }> = {
  negative_net: { label: 'hr.payroll.attention.negativeNet', blocking: true },
  no_bank: { label: 'hr.payroll.attention.noBank', blocking: false },
  prorated: { label: 'hr.payroll.attention.prorated', blocking: false },
  not_eligible: { label: 'hr.payroll.attention.notEligible', blocking: false },
};

/** "-1234.50" → -123450n. Amounts always carry two decimals (contracts `Money`). */
export const paisa = (amount: string): bigint => BigInt(amount.replace('.', ''));
export const sameAmount = (a: string, b: string) => paisa(a) === paisa(b);

/** "+2.1% vs last month" (or "+3 vs last month" for counts); none without a base. */
export function compareTo(
  current: bigint,
  previous: bigint,
  vsText: (change: string) => string,
  options: { locale: string; percent: boolean; upIsGood?: boolean },
): StatCardComparison | undefined {
  const diff = current - previous;
  const direction = diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat';
  const sign = diff > 0n ? '+' : diff < 0n ? '−' : '';
  const abs = diff < 0n ? -diff : diff;
  let change: string;
  if (options.percent) {
    if (previous === 0n) return undefined;
    const base = previous < 0n ? -previous : previous;
    const tenths = (abs * 1000n + base / 2n) / base;
    change = `${sign}${tenths / 10n}.${tenths % 10n}%`;
  } else change = `${sign}${abs}`;
  const text = vsText(options.locale === 'bn' ? toBanglaDigits(change) : change);
  const good = options.upIsGood ?? true;
  return {
    direction,
    text,
    sentiment:
      direction === 'flat' ? 'neutral' : (direction === 'up') === good ? 'positive' : 'negative',
  };
}

const BOM = String.fromCharCode(0xfeff);
const csvCell = (v: string | null) => `"${(v ?? '').replace(/"/g, '""')}"`;

type AdviceRow = PayrollBankAdviceResponse['cash']['rows'][number];
/** The bank advice (or cash sheet) as CSV with a header row; amounts as plain decimals. */
export function adviceCsv(rows: readonly AdviceRow[], headers: readonly string[]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows)
    lines.push(
      [
        r.employeeCode,
        r.employeeName,
        r.bankName,
        r.bankBranch,
        r.bankAccountName,
        r.bankAccountNo,
        r.bankRoutingNo,
        r.net,
      ]
        .map(csvCell)
        .join(','),
    );
  // A BOM so Excel opens Bangla names as UTF-8.
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

export const ADVICE_COLUMNS: readonly MessageKey[] = [
  'hr.payroll.advice.code',
  'hr.payroll.advice.name',
  'hr.payroll.advice.bank',
  'hr.payroll.advice.branch',
  'hr.payroll.advice.accountName',
  'hr.payroll.advice.accountNo',
  'hr.payroll.advice.routing',
  'hr.payroll.advice.amount',
];
