'use client';
// "Viewing as" strip (09 §2.6 #8, P1-04c): while an administrator views as someone, every
// page says so — whose eyes, that nothing can be changed, how long is left — with Stop.
import { useMe, useStopViewAs } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert } from '@nexus/ui';
import { useEffect, useState } from 'react';

/** Whole minutes left (at least 1 while not expired). */
export function minutesLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000));
}

export function ViewAsBanner() {
  const { t } = useI18n();
  const me = useMe();
  const stop = useStopViewAs();
  const viewAs = me.data?.viewAs ?? null;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!viewAs) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [viewAs]);

  if (!viewAs) return null;
  const left = minutesLeft(viewAs.expiresAt, now);
  const end = () =>
    stop.mutate(undefined, {
      // A full load: nothing of the other person's data stays on screen.
      onSuccess: () => window.location.assign(`/admin/users/${viewAs.user.id}`),
    });

  return (
    <InlineAlert tone="warning" className="sticky top-0 z-20 mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <strong>{t('viewAs.banner', { name: viewAs.user.fullName })}</strong>{' '}
          <span>{t('viewAs.readOnly')}</span>{' '}
          <span className="tabular-nums">{t('viewAs.minutesLeft', { count: left })}</span>
        </p>
        <Button size="sm" variant="outline" onClick={end} disabled={stop.isPending}>
          {stop.isPending ? t('viewAs.stopping') : t('viewAs.stop')}
        </Button>
      </div>
    </InlineAlert>
  );
}
