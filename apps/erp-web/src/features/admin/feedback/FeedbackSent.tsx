'use client';
// Feedback sent (P9-13, list pattern 14 §4): what this company's users sent to Nexus support from
// the account menu — who, from which screen, on which release, and whether the server has handed
// it to support yet. Opening an item shows the whole message and its screenshot.
import { useFeedbackList, useFeedbackScreenshot } from '@nexus/api-client';
import type { FeedbackItem, FeedbackKind } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  DateText,
  EmptyState,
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
} from '@nexus/ui';
import { useEffect, useMemo, useState } from 'react';

import { ErrorAlert, QueryState } from '../common';

export const KIND_KEYS: Record<FeedbackKind, MessageKey> = {
  problem: 'feedback.kind.problem',
  idea: 'feedback.kind.idea',
  question: 'feedback.kind.question',
};
const PAGE_SIZE = 25;

export function FeedbackSent() {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(1);
  const list = useFeedbackList(page, PAGE_SIZE);
  const [open, setOpen] = useState<FeedbackItem | null>(null);
  const items = list.data?.items ?? [];
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader title={t('feedback.admin.title')} description={t('feedback.admin.description')} />
      <QueryState isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {items.length ? (
          <>
            <div className="relative overflow-x-auto rounded-card border bg-surface">
              <Table aria-label={t('feedback.admin.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('feedback.admin.when')}</TableHead>
                    <TableHead scope="col">{t('feedback.admin.who')}</TableHead>
                    <TableHead scope="col">{t('feedback.kind.label')}</TableHead>
                    <TableHead scope="col">{t('feedback.message')}</TableHead>
                    <TableHead scope="col">{t('feedback.admin.status')}</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">{t('feedback.admin.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((f) => (
                    <TableRow key={f.id}>
                      <TableCell className="whitespace-nowrap">
                        <DateText value={f.createdAt} locale={locale} mode="datetime" />
                      </TableCell>
                      <TableCell>{f.user.name ?? '—'}</TableCell>
                      <TableCell>{t(KIND_KEYS[f.kind])}</TableCell>
                      <TableCell className="max-w-xs truncate">{f.message}</TableCell>
                      <TableCell>
                        <StatusBadge tone={f.status === 'sent' ? 'success' : 'neutral'}>
                          {t(
                            f.status === 'sent'
                              ? 'feedback.status.sent'
                              : 'feedback.status.pending',
                          )}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('feedback.admin.openNamed', {
                            name: f.user.name ?? '—',
                          })}
                          onClick={() => setOpen(f)}
                        >
                          {t('feedback.admin.open')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {pages > 1 ? (
              <nav
                aria-label={t('feedback.admin.pagination')}
                className="flex items-center justify-between gap-2"
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('feedback.admin.previous')}
                </Button>
                <span className="text-sm text-muted-foreground">
                  {t('feedback.admin.pageOf', { page, pages })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('feedback.admin.next')}
                </Button>
              </nav>
            ) : null}
          </>
        ) : (
          <EmptyState
            headingLevel={2}
            title={t('feedback.admin.empty')}
            description={t('feedback.admin.emptyDescription')}
          />
        )}
      </QueryState>
      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent
          closeLabel={t('shell.nav.close')}
          className="w-full overflow-y-auto sm:max-w-lg"
        >
          {open ? <FeedbackDetail item={open} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function FeedbackDetail({ item }: { item: FeedbackItem }) {
  const { t, locale } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      <SheetHeader>
        <SheetTitle>{t(KIND_KEYS[item.kind])}</SheetTitle>
        <SheetDescription>
          {t('feedback.admin.from', { name: item.user.name ?? '—' })}
        </SheetDescription>
      </SheetHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-4 text-sm">
        <dt className="text-muted-foreground">{t('feedback.admin.when')}</dt>
        <dd>
          <DateText value={item.createdAt} locale={locale} mode="datetime" />
        </dd>
        <dt className="text-muted-foreground">{t('feedback.admin.page')}</dt>
        <dd className="font-mono text-xs break-all">{item.page}</dd>
        <dt className="text-muted-foreground">{t('feedback.admin.version')}</dt>
        <dd className="tabular-nums">{item.runtimeVersion}</dd>
        <dt className="text-muted-foreground">{t('feedback.admin.status')}</dt>
        <dd>
          {item.status === 'sent' && item.sentAt ? (
            <>
              {t('feedback.status.sent')} ·{' '}
              <DateText value={item.sentAt} locale={locale} mode="datetime" />
            </>
          ) : (
            t('feedback.status.pending')
          )}
        </dd>
      </dl>
      <p className="px-4 text-sm whitespace-pre-wrap">{item.message}</p>
      {item.hasScreenshot ? <ScreenshotView id={item.id} /> : null}
    </div>
  );
}

function ScreenshotView({ id }: { id: string }) {
  const { t } = useI18n();
  const shot = useFeedbackScreenshot(id, true);
  const url = useObjectUrl(shot.data);
  if (shot.error) return <ErrorAlert error={shot.error} />;
  if (!url) return <Skeleton className="mx-4 h-48" aria-label={t('state.loading')} />;
  return (
    // An object URL of the API's answer (image/png or image/jpeg, nosniff).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={t('feedback.admin.screenshot')}
      className="mx-4 rounded-md border object-contain"
    />
  );
}

/** An object URL for a Blob, revoked when the Blob changes or the component goes away. */
function useObjectUrl(blob: Blob | undefined): string | null {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return url;
}
