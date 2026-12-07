'use client';
// "Send reminder" on Sale 360 (P5-17): tells the user what goes to whom before it is sent — the
// overdue reminder when something is overdue, else the next due — and in which language. The
// server picks the same way and queues the SMS through the client's SMS provider.
import { isApiError, useSendSaleReminder } from '@nexus/api-client';
import type { SaleDetail } from '@nexus/contracts';
import { formatDate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  MoneyText,
  NativeSelect,
  toast,
} from '@nexus/ui';
import { type FormEvent, useState } from 'react';

/** What a reminder would say now; null when there is nothing to remind of. */
export function reminderOf(s: SaleDetail): 'overdue' | 'due' | null {
  if (s.status !== 'active') return null;
  if (s.summary.overdueCount > 0) return 'overdue';
  return s.summary.nextDue ? 'due' : null;
}

export function ReminderDialog({ s, onClose }: { s: SaleDetail; onClose: () => void }) {
  const { t, locale } = useI18n();
  const send = useSendSaleReminder(s.id);
  const [language, setLanguage] = useState<'en' | 'bn'>(locale === 'bn' ? 'bn' : 'en');
  const primary = s.applicants.find((a) => a.role === 'primary') ?? s.applicants[0];
  const kind = reminderOf(s);
  const phone = primary?.phone ?? null;

  const go = (e: FormEvent) => {
    e.preventDefault();
    send.mutate(
      { locale: language },
      {
        onSuccess: (out) => {
          toast.success(t('re.reminder.sent', { to: out.to }));
          onClose();
        },
        onError: (err) => toast.error(isApiError(err) ? err.message : t('errors.network')),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form noValidate onSubmit={go} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.reminder.title')}</DialogTitle>
            <DialogDescription>
              {primary
                ? t('re.reminder.to', { name: primary.name, phone: phone ?? '—' })
                : t('re.reminder.noApplicant')}
            </DialogDescription>
          </DialogHeader>
          {!phone ? (
            <InlineAlert tone="warning">{t('re.reminder.noPhone')}</InlineAlert>
          ) : kind === 'overdue' ? (
            <p className="text-sm">
              {t('re.reminder.overdue', { count: String(s.summary.overdueCount) })}{' '}
              <MoneyText amount={s.summary.overdue} locale={locale} />
            </p>
          ) : kind === 'due' && s.summary.nextDue ? (
            <p className="text-sm">
              {t('re.reminder.due', { date: formatDate(s.summary.nextDue.date, { locale }) })}{' '}
              <MoneyText amount={s.summary.nextDue.amount} locale={locale} />
            </p>
          ) : (
            <InlineAlert tone="info">{t('re.reminder.nothingDue')}</InlineAlert>
          )}
          <FormField label={t('re.reminder.language')}>
            {(p) => (
              <NativeSelect
                {...p}
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'en' | 'bn')}
              >
                <option value="bn">বাংলা</option>
                <option value="en">English</option>
              </NativeSelect>
            )}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={!phone || !kind || send.isPending}>
              {t('re.reminder.send')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
