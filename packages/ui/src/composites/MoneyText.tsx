// Money display (docs/11 §3.6): ৳1,25,000.00 / ৳১,২৫,০০০.০০, tabular figures, exact
// (amounts are decimal strings — never JS numbers, AGENTS.md §3 rule 5). Screen readers
// hear the currency code ("BDT 1,25,000.00") instead of the symbol.
import {
  type Digits,
  formatMoney,
  type Grouping,
  type Locale,
  moneyAccessibleText,
} from '@nexus/i18n';

import { cn } from '../lib/cn.js';

export interface MoneyTextProps {
  /** Decimal string, e.g. "125000.00" (validated; invalid input throws). */
  amount: string;
  locale: Locale;
  currency?: string;
  grouping?: Grouping;
  digits?: Digits;
  scale?: number;
  /** Colour negative amounts with the danger tone (the minus sign is always shown). */
  highlightNegative?: boolean;
  className?: string;
}

export function MoneyText({
  amount,
  locale,
  currency,
  grouping,
  digits,
  scale,
  highlightNegative = false,
  className,
}: MoneyTextProps) {
  const options = {
    locale,
    ...(currency ? { currency } : {}),
    ...(grouping ? { grouping } : {}),
    ...(digits ? { digits } : {}),
    ...(scale !== undefined ? { scale } : {}),
  };
  const text = formatMoney(amount, options);
  return (
    <span
      data-slot="money-text"
      className={cn(
        'whitespace-nowrap tabular-nums',
        highlightNegative && text.startsWith('-') && 'text-danger',
        className,
      )}
    >
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{moneyAccessibleText(amount, options)}</span>
    </span>
  );
}
