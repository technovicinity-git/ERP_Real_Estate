'use client';
// Notifications bell (14 §6): unread count in the button's name and as a badge; a popover
// list with deep links, relative times and "Mark all as read".
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { BellIcon } from '@nexus/icons';
import {
  Button,
  cn,
  DateText,
  EmptyState,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Skeleton,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useState } from 'react';

import { unreadCount, useMarkNotificationsRead, useNotifications } from './use-notifications';

export function NotificationsBell() {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const { data, isPending } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const unread = unreadCount(data);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unread > 0
              ? t('shell.notifications.labelUnread', { count: unread })
              : t('shell.notifications.label')
          }
        >
          <BellIcon size={20} />
          {unread > 0 ? (
            // The number is drawn with CSS (content: attr()), not as text: the button's name
            // already says "2 unread", and a visible "9+" would not match it (WCAG 2.5.3).
            <span
              aria-hidden="true"
              data-count={unread > 9 ? '9+' : String(unread)}
              className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-none font-semibold text-danger-foreground tabular-nums after:content-[attr(data-count)]"
            />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-labelledby={headingId}
        className="w-[min(24rem,calc(100vw-1rem))] p-0"
      >
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
          <h2 id={headingId} className="text-sm font-semibold">
            {t('shell.notifications.title')}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={unread === 0}
            onClick={() => markRead.mutate('all')}
          >
            {t('shell.notifications.markAllRead')}
          </Button>
        </div>
        {isPending ? (
          <div className="space-y-2 p-4" aria-hidden="true">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            className="py-8"
            headingLevel={3}
            title={t('shell.notifications.empty')}
            description={t('shell.notifications.emptyDescription')}
          />
        ) : (
          <ul className="max-h-[min(28rem,70dvh)] overflow-y-auto">
            {data.items.map((n) => {
              const isUnread = !n.readAt;
              const content = (
                <>
                  <span className="flex items-start gap-2">
                    {isUnread ? (
                      <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary">
                        <span className="sr-only">{t('shell.notifications.unread')}</span>
                      </span>
                    ) : (
                      <span className="size-2 shrink-0" aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={cn('block break-words', isUnread && 'font-semibold')}>
                        {resolveText(n.title, locale)}
                      </span>
                      <span className="mt-0.5 block text-muted-foreground break-words">
                        {resolveText(n.body, locale)}
                      </span>
                      <DateText
                        value={n.createdAt}
                        locale={locale}
                        mode="relative"
                        className="mt-1 block text-xs text-muted-foreground"
                      />
                    </span>
                  </span>
                </>
              );
              const rowClass =
                'block px-4 py-3 text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';
              return (
                <li key={n.id} className="border-b last:border-b-0">
                  {n.link ? (
                    <Link
                      href={n.link}
                      prefetch={false}
                      className={rowClass}
                      onClick={() => {
                        if (isUnread) markRead.mutate([n.id]);
                        setOpen(false);
                      }}
                    >
                      {content}
                    </Link>
                  ) : (
                    <div className={rowClass}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
