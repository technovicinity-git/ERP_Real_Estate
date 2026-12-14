'use client';
// Account menu (14 §3.1 topbar): who is signed in, security, change password, help (the guide
// section for this screen, and all guides — P9-11), what's new and send feedback (P9-13; hidden
// when the client turned feedback off), sign out.
import { useLogout, useMe, useMetaBootstrap } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { useStoreApis } from '@nexus/stores';
import { Button, Popover, PopoverContent, PopoverTrigger, Skeleton } from '@nexus/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId, useState } from 'react';

import { FeedbackDialog } from '../feedback/FeedbackDialog';
import { helpForPath } from '../help/guides';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}

export function UserMenu() {
  const { t, locale } = useI18n();
  const me = useMe();
  const bootstrap = useMetaBootstrap(locale, { enabled: me.isSuccess });
  const feedbackOn = bootstrap.data?.featureFlags['core_admin.feedback'] !== false;
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const logout = useLogout();
  const { session } = useStoreApis();
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const pathname = usePathname();
  const screenHelp = helpForPath(pathname);

  if (!me.data) return <Skeleton aria-hidden="true" className="size-control rounded-full" />;
  const { user } = me.data;

  const signOut = () =>
    logout.mutate(undefined, {
      onSettled: () => {
        session.getState().reset();
        window.location.assign('/login?signedOut=1');
      },
    });

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label={t('shell.account.label', { name: user.fullName })}
          >
            {/* Initials drawn with CSS (content: attr()), not as text: the button is named by
              its aria-label, and visible text that isn't part of that name fails WCAG 2.5.3. */}
            <span
              aria-hidden="true"
              data-initials={initials(user.fullName)}
              className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground after:content-[attr(data-initials)]"
            />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" aria-labelledby={headingId} className="w-64 p-0">
          <div className="border-b px-4 py-3">
            <p id={headingId} className="truncate text-sm font-semibold">
              {user.fullName}
            </p>
            <p className="truncate text-xs text-muted-foreground">{user.email ?? user.username}</p>
          </div>
          <div className="flex flex-col p-1">
            <Button asChild variant="ghost" size="sm" className="justify-start">
              <Link href="/account/security" onClick={() => setOpen(false)}>
                {t('shell.account.security')}
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="justify-start">
              <Link href="/change-password" onClick={() => setOpen(false)}>
                {t('shell.account.changePassword')}
              </Link>
            </Button>
            {screenHelp ? (
              <Button asChild variant="ghost" size="sm" className="justify-start">
                <Link href={screenHelp} onClick={() => setOpen(false)}>
                  {t('shell.account.helpScreen')}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="ghost" size="sm" className="justify-start">
              <Link href="/help" onClick={() => setOpen(false)}>
                {t('shell.account.help')}
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="justify-start">
              <Link href="/whats-new" onClick={() => setOpen(false)}>
                {t('shell.account.whatsNew')}
              </Link>
            </Button>
            {feedbackOn ? (
              <Button
                variant="ghost"
                size="sm"
                className="justify-start"
                onClick={() => {
                  setOpen(false);
                  setFeedbackOpen(true);
                }}
              >
                {t('shell.account.feedback')}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="justify-start"
              onClick={signOut}
              disabled={logout.isPending}
            >
              {logout.isPending ? t('shell.account.signingOut') : t('shell.account.signOut')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {feedbackOn ? <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} /> : null}
    </>
  );
}
