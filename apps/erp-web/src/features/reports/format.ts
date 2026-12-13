// How a report value shows on screen (money with ৳ and lakh grouping, numbers, dates) — the
// same @nexus/i18n formatters as the rest of the app; values stay exact strings until here.
import { formatDate, formatMoney, formatNumber, type Locale } from '@nexus/i18n';

export function formatReportValue(value: unknown, format: string | null, locale: Locale): string {
  if (value === null || value === undefined || value === '') return '—';
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);
  const numeric = /^-?\d+(\.\d+)?$/.test(text);
  if (format === 'money' && numeric) return formatMoney(text, { locale });
  if ((format === 'number' || format === 'percent') && numeric) {
    const n = formatNumber(text, { locale });
    return format === 'percent' ? `${n}%` : n;
  }
  if ((format === 'date' || format === 'datetime') && typeof value === 'string') {
    try {
      return formatDate(value, { locale });
    } catch {
      return text;
    }
  }
  return text;
}
