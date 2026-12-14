'use client';
// Support inbox (P9-13, 04 §6): feedback the users of client installations sent from their
// account menu, forwarded by each installation's agent. Newest first, filtered by status
// (new / read / done); opening one shows the whole message, where it came from and its
// screenshot, and marks it read. Marking needs `cp.support.write` (audited).
import { type SupportFeedbackItem, type SupportFeedbackStatus } from '@nexus/control-contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  DateText,
  EmptyState,
  NativeSelect,
  PageHeader,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useEffect, useId, useMemo, useState } from 'react';

import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock } from '../console/common';
import { useSetSupportStatus, useSupportFeedback, useSupportScreenshot } from './hooks';

const KIND_KEYS: Record<SupportFeedbackItem['kind'], MessageKey> = {
  problem: 'cp.support.kind.problem',
  idea: 'cp.support.kind.idea',
  question: 'cp.support.kind.question',
};
const STATUS_KEYS: Record<SupportFeedbackStatus, MessageKey> = {
  new: 'cp.support.status.new',
  read: 'cp.support.status.read',
  done: 'cp.support.status.done',
};
const STATUS_TONES = { new: 'info', read: 'neutral', done: 'success' } as const;
const ALL = 'all';

export function SupportInbox() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<SupportFeedbackStatus | typeof ALL>('new');
  const [page, setPage] = useState(1);
  const list = useSupportFeedback(status === ALL ? null : status, page);
  // The opened item itself: marking it read may drop it from the filtered list.
  const [open, setOpen] = useState<SupportFeedbackItem | null>(null);
  const filterId = useId();
  const items = list.data?.items ?? [];
  const meta = list.data?.meta;
  const pages = meta ? Math.max(1, Math.ceil(meta.total / meta.pageSize)) : 1;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('cp.support.title')}
        description={t('cp.support.description')}
        {...(meta ? { meta: t('cp.support.unread', { count: meta.unread }) } : {})}
      />
      <div className="flex flex-col gap-1.5 sm:w-48">
        <label htmlFor={filterId} className="text-sm font-medium">
          {t('cp.support.statusLabel')}
        </label>
        <NativeSelect
          id={filterId}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(1);
          }}
        >
          <option value={ALL}>{t('cp.support.all')}</option>
          {(Object.keys(STATUS_KEYS) as SupportFeedbackStatus[]).map((s) => (
            <option key={s} value={s}>
              {t(STATUS_KEYS[s])}
            </option>
          ))}
        </NativeSelect>
      </div>
      <QueryBlock isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {items.length === 0 ? (
          <EmptyState
            headingLevel={2}
            title={t('cp.support.empty')}
            description={t('cp.support.emptyHint')}
          />
        ) : (
          <>
            <div className="relative overflow-x-auto rounded-card border">
              <Table aria-label={t('cp.support.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('cp.support.received')}</TableHead>
                    <TableHead scope="col">{t('cp.support.client')}</TableHead>
                    <TableHead scope="col">{t('cp.support.kindLabel')}</TableHead>
                    <TableHead scope="col">{t('cp.support.message')}</TableHead>
                    <TableHead scope="col">{t('cp.support.statusLabel')}</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">{t('cp.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((f) => (
                    <TableRow key={f.id}>
                      <TableCell className="whitespace-nowrap">
                        <DateText value={f.receivedAt} locale={locale} mode="datetime" />
                      </TableCell>
                      <TableCell>
                        {f.client.name}
                        <span className="block text-xs text-muted-foreground">
                          {f.instance.name}
                        </span>
                      </TableCell>
                      <TableCell>{t(KIND_KEYS[f.kind])}</TableCell>
                      <TableCell className="max-w-xs truncate">{f.message}</TableCell>
                      <TableCell>
                        <StatusBadge tone={STATUS_TONES[f.status]}>
                          {t(STATUS_KEYS[f.status])}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="text-end">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={t('cp.support.openNamed', {
                            name: f.userName,
                            client: f.client.name,
                          })}
                          onClick={() => setOpen(f)}
                        >
                          {t('cp.support.open')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {pages > 1 ? (
              <nav
                aria-label={t('cp.pagination')}
                className="flex items-center justify-between gap-2"
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('cp.previous')}
                </Button>
                <span className="text-sm text-muted-foreground">
                  {t('cp.pageOf', { page, pages })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('cp.next')}
                </Button>
              </nav>
            ) : null}
          </>
        )}
      </QueryBlock>
      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent
          closeLabel={t('cp.support.close')}
          className="w-full overflow-y-auto sm:max-w-lg"
        >
          {open ? <Detail key={open.id} item={open} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Detail({ item }: { item: SupportFeedbackItem }) {
  const { t, locale } = useI18n();
  const canWrite = useVendorPermissions().has('cp.support.write');
  const setStatus = useSetSupportStatus();
  // Opening a new item marks it read (support has seen it).
  const { mutate } = setStatus;
  const [status, setLocalStatus] = useState(item.status);
  useEffect(() => {
    if (canWrite && item.status === 'new')
      mutate({ id: item.id, status: 'read' }, { onSuccess: () => setLocalStatus('read') });
  }, [canWrite, item.id, item.status, mutate]);

  return (
    <div className="flex flex-col gap-4">
      <SheetHeader>
        <SheetTitle>{t(KIND_KEYS[item.kind])}</SheetTitle>
        <SheetDescription>
          {t('cp.support.from', { name: item.userName, client: item.client.name })}
        </SheetDescription>
      </SheetHeader>
      <ErrorAlert error={setStatus.error} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-4 text-sm">
        <dt className="text-muted-foreground">{t('cp.support.instance')}</dt>
        <dd>{item.instance.name}</dd>
        <dt className="text-muted-foreground">{t('cp.support.sent')}</dt>
        <dd>
          <DateText value={item.sentAt} locale={locale} mode="datetime" />
        </dd>
        <dt className="text-muted-foreground">{t('cp.support.page')}</dt>
        <dd className="font-mono text-xs break-all">{item.page}</dd>
        <dt className="text-muted-foreground">{t('cp.support.version')}</dt>
        <dd className="tabular-nums">{item.runtimeVersion}</dd>
        <dt className="text-muted-foreground">{t('cp.support.language')}</dt>
        <dd>{item.locale === 'bn' ? 'বাংলা' : 'English'}</dd>
      </dl>
      <p className="px-4 text-sm whitespace-pre-wrap" lang={item.locale}>
        {item.message}
      </p>
      {item.hasScreenshot ? <Screenshot id={item.id} /> : null}
      {canWrite && status !== 'done' ? (
        <div className="px-4">
          <Button
            type="button"
            disabled={setStatus.isPending}
            onClick={() =>
              setStatus.mutate(
                { id: item.id, status: 'done' },
                {
                  onSuccess: () => {
                    setLocalStatus('done');
                    toast.success(t('cp.support.doneToast'));
                  },
                },
              )
            }
          >
            {t('cp.support.markDone')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Screenshot({ id }: { id: string }) {
  const { t } = useI18n();
  const shot = useSupportScreenshot(id, true);
  const url = useMemo(() => (shot.data ? URL.createObjectURL(shot.data) : null), [shot.data]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  if (shot.error) return <ErrorAlert error={shot.error} />;
  if (!url) return <Skeleton className="mx-4 h-48" aria-label={t('cp.support.loadingShot')} />;
  return (
    // An object URL of the API's answer (image/png or image/jpeg, nosniff).
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={t('cp.support.screenshot')} className="mx-4 rounded-md border" />
  );
}
