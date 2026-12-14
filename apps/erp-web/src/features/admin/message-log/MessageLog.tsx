'use client';
// Message log (P1-10): every e-mail/SMS the system sent or tried — status, attempts, provider,
// its reference and the last error; failed ones can be sent again.
import { useCan, useMessageLog, useRetryMessage } from '@nexus/api-client';
import type { MessageChannelValue, MessageLogEntry, MessageStatusValue } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  DateText,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useEffect, useId, useState } from 'react';

import { ErrorAlert, QueryState } from '../common';
import { STATUS_KEYS, STATUS_TONES } from '../integrations/model';

const ALL = 'all';

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function MessageLog() {
  const { t, locale } = useI18n();
  const [channel, setChannel] = useState<MessageChannelValue | typeof ALL>(ALL);
  const [status, setStatus] = useState<MessageStatusValue | typeof ALL>(ALL);
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 300);
  const log = useMessageLog({
    ...(channel !== ALL ? { channel } : {}),
    ...(status !== ALL ? { status } : {}),
    ...(search ? { q: search } : {}),
  });
  const [open, setOpen] = useState<MessageLogEntry | null>(null);
  const ids = { channel: useId(), status: useId(), q: useId() };
  const items = log.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('admin.messageLog.title')}
        description={t('admin.messageLog.description')}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1.5 sm:w-40">
          <span id={ids.channel} className="text-sm font-medium">
            {t('admin.messageLog.channel')}
          </span>
          <Select value={channel} onValueChange={(v) => setChannel(v as typeof channel)}>
            <SelectTrigger aria-labelledby={ids.channel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('admin.messageLog.all')}</SelectItem>
              <SelectItem value="email">{t('admin.integrations.email')}</SelectItem>
              <SelectItem value="sms">{t('admin.integrations.sms')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5 sm:w-40">
          <span id={ids.status} className="text-sm font-medium">
            {t('admin.messageLog.statusLabel')}
          </span>
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger aria-labelledby={ids.status}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('admin.messageLog.all')}</SelectItem>
              {(Object.keys(STATUS_KEYS) as MessageStatusValue[]).map((s) => (
                <SelectItem key={s} value={s}>
                  {t(STATUS_KEYS[s])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-1 flex-col gap-1.5">
          <label htmlFor={ids.q} className="text-sm font-medium">
            {t('admin.messageLog.search')}
          </label>
          <Input id={ids.q} type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <QueryState isPending={log.isPending} error={log.error} onRetry={() => void log.refetch()}>
        {items.length ? (
          <>
            <div className="relative overflow-x-auto rounded-card border bg-surface">
              <Table aria-label={t('admin.messageLog.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('admin.messageLog.when')}</TableHead>
                    <TableHead scope="col">{t('admin.messageLog.channel')}</TableHead>
                    <TableHead scope="col">{t('admin.messageLog.to')}</TableHead>
                    <TableHead scope="col">{t('admin.messageLog.template')}</TableHead>
                    <TableHead scope="col">{t('admin.messageLog.statusLabel')}</TableHead>
                    <TableHead scope="col">{t('admin.messageLog.attempts')}</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">{t('admin.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="whitespace-nowrap">
                        <DateText value={m.createdAt} locale={locale} mode="datetime" />
                      </TableCell>
                      <TableCell>
                        {m.channel === 'email'
                          ? t('admin.integrations.email')
                          : t('admin.integrations.sms')}
                      </TableCell>
                      <TableCell className="font-mono text-sm break-all">{m.to}</TableCell>
                      <TableCell className="font-mono text-xs">{m.templateKey ?? '—'}</TableCell>
                      <TableCell>
                        <StatusBadge tone={STATUS_TONES[m.status]}>
                          {t(STATUS_KEYS[m.status])}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="tabular-nums">{m.attempts}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('admin.messageLog.openNamed', { to: m.to })}
                          onClick={() => setOpen(m)}
                        >
                          {t('admin.messageLog.open')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {log.hasNextPage ? (
              <div>
                <Button
                  variant="outline"
                  disabled={log.isFetchingNextPage}
                  onClick={() => void log.fetchNextPage()}
                >
                  {t('admin.messageLog.more')}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState
            headingLevel={2}
            title={t('admin.messageLog.empty')}
            description={t('admin.messageLog.emptyDescription')}
          />
        )}
      </QueryState>
      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent
          closeLabel={t('shell.nav.close')}
          className="w-full overflow-y-auto sm:max-w-lg"
        >
          {open ? <MessageDetail message={open} onRetried={setOpen} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function MessageDetail({
  message: m,
  onRetried,
}: {
  message: MessageLogEntry;
  onRetried: (m: MessageLogEntry) => void;
}) {
  const { t, locale } = useI18n();
  const canRetry = useCan('core.message_log.retry');
  const retry = useRetryMessage();
  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[8rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
  return (
    <>
      <SheetHeader>
        <SheetTitle>{t('admin.messageLog.detail')}</SheetTitle>
        <SheetDescription className="break-all">{m.to}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-4 px-4 pb-4">
        <dl className="flex flex-col gap-2">
          {row(
            t('admin.messageLog.statusLabel'),
            <StatusBadge tone={STATUS_TONES[m.status]}>{t(STATUS_KEYS[m.status])}</StatusBadge>,
          )}
          {row(
            t('admin.messageLog.when'),
            <DateText value={m.createdAt} locale={locale} mode="datetime" />,
          )}
          {m.sentAt
            ? row(
                t('admin.messageLog.sentAt'),
                <DateText value={m.sentAt} locale={locale} mode="datetime" />,
              )
            : null}
          {row(t('admin.messageLog.attempts'), m.attempts)}
          {row(
            t('admin.messageLog.provider'),
            m.provider?.name ?? (m.status === 'sent' ? t('admin.messageLog.serverMail') : '—'),
          )}
          {m.providerRef
            ? row(
                t('admin.messageLog.reference'),
                <span className="font-mono text-xs">{m.providerRef}</span>,
              )
            : null}
          {m.templateKey
            ? row(
                t('admin.messageLog.template'),
                <span className="font-mono text-xs">{m.templateKey}</span>,
              )
            : null}
          {m.requestedBy ? row(t('admin.messageLog.requestedBy'), m.requestedBy.fullName) : null}
          {m.error
            ? row(t('admin.messageLog.error'), <span className="text-danger">{m.error}</span>)
            : null}
        </dl>
        {m.subject ? <strong className="text-sm">{m.subject}</strong> : null}
        <pre
          lang={m.locale}
          className="rounded-card bg-muted p-3 font-sans text-sm break-words whitespace-pre-wrap"
        >
          {m.body}
        </pre>
        <ErrorAlert error={retry.error} />
        {m.status === 'failed' && canRetry ? (
          <div>
            <Button
              disabled={retry.isPending}
              onClick={() =>
                retry.mutate(m.id, {
                  onSuccess: (next) => {
                    toast.success(t('admin.messageLog.retried'));
                    onRetried(next);
                  },
                })
              }
            >
              {t('admin.messageLog.retry')}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}
