'use client';
// A booking's payment schedule (P5-08): one row per due with its type ("Installment 3 of 36"),
// due date (milestone dues wait for the milestone), amount, paid and status; the total row adds
// up to the booking amount exactly. Used by the wizard's preview, the booking page and the
// reschedule dialog's "before" view.
import type { DueStatus, DueType, ScheduleLine } from '@nexus/contracts';
import { Decimal } from '@nexus/contracts';
import { formatDate, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { MoneyText, StatusBadge } from '@nexus/ui';

export const DUE_TYPE_KEYS: Record<DueType, MessageKey> = {
  booking_money: 're.due.bookingMoney',
  down_payment: 're.due.downPayment',
  installment: 're.due.installment',
  milestone: 're.due.milestone',
  charge: 're.due.charge',
};
const STATUS_KEYS: Record<DueStatus, MessageKey> = {
  paid: 're.dueStatus.paid',
  waived: 're.dueStatus.waived',
  awaiting_milestone: 're.dueStatus.awaitingMilestone',
  overdue: 're.dueStatus.overdue',
  partial: 're.dueStatus.partial',
  due: 're.dueStatus.due',
  upcoming: 're.dueStatus.upcoming',
};
const STATUS_TONE: Record<DueStatus, 'success' | 'neutral' | 'danger' | 'warning' | 'info'> = {
  paid: 'success',
  waived: 'neutral',
  awaiting_milestone: 'info',
  overdue: 'danger',
  partial: 'warning',
  due: 'warning',
  upcoming: 'neutral',
};

export function sumOf(rows: readonly { amount: string }[]) {
  return rows.reduce((s, r) => s.plus(r.amount || '0'), new Decimal(0)).toFixed(2);
}

export function ScheduleTable({
  rows,
  caption,
  showPaid = false,
}: {
  rows: readonly ScheduleLine[];
  caption: string;
  showPaid?: boolean;
}) {
  const { t, locale } = useI18n();
  const label = (r: ScheduleLine) => {
    const base = r.label || t(DUE_TYPE_KEYS[r.dueType]);
    return r.partCount > 1
      ? t('re.due.partOf', { name: base, n: r.partNo, of: r.partCount })
      : base;
  };
  return (
    <div className="relative overflow-x-auto rounded-card border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/50 text-start text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              #
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.schedule.due')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.schedule.date')}
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">
              {t('re.schedule.amount')}
            </th>
            {showPaid ? (
              <th scope="col" className="px-3 py-2 text-end font-medium">
                {t('re.schedule.paid')}
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.schedule.status')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.seq}-${r.id ?? ''}`} className="border-t">
              <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{r.seq}</td>
              <td className="px-3 py-1.5">{label(r)}</td>
              <td className="px-3 py-1.5 tabular-nums">
                {r.dueDate
                  ? formatDate(r.dueDate, { locale })
                  : t('re.schedule.whenMilestone', { milestone: r.milestoneKey ?? '' })}
              </td>
              <td className="px-3 py-1.5 text-end tabular-nums">
                <MoneyText amount={r.amount} locale={locale} />
              </td>
              {showPaid ? (
                <td className="px-3 py-1.5 text-end tabular-nums">
                  <MoneyText amount={r.paidAmount} locale={locale} />
                </td>
              ) : null}
              <td className="px-3 py-1.5">
                <StatusBadge tone={STATUS_TONE[r.status]}>{t(STATUS_KEYS[r.status])}</StatusBadge>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t bg-muted/30 font-semibold">
            <td className="px-3 py-2" colSpan={3}>
              {t('re.schedule.total')}
            </td>
            <td className="px-3 py-2 text-end tabular-nums">
              <MoneyText amount={sumOf(rows)} locale={locale} />
            </td>
            {showPaid ? <td /> : null}
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
