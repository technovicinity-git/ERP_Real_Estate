'use client';
// Security settings of the signed-in user (09 §1, P1-03): two-step verification on/off,
// recovery codes left, create new codes. Loading, error and both states are handled.
import { useMe } from '@nexus/api-client';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorState,
  InlineAlert,
  Skeleton,
  StatusBadge,
} from '@nexus/ui';
import { useState } from 'react';

import { useIsClient } from '../../lib/use-is-client';
import { DisableMfaDialog, MfaSetupDialog, RegenerateCodesDialog } from './MfaDialogs';

/** Below this many unused recovery codes, suggest creating new ones. */
const LOW_CODES = 3;

type Open = 'setup' | 'regenerate' | 'disable' | null;

export function SecuritySettings() {
  const { t, locale } = useI18n();
  const me = useMe();
  const hydrated = useIsClient();
  const [open, setOpen] = useState<Open>(null);
  const dialog = (name: Exclude<Open, null>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  });

  // Server HTML first (see useIsClient): /auth/me may arrive before this page hydrates.
  if (me.isPending || !hydrated) {
    return (
      <div aria-busy="true" className="flex flex-col gap-3 rounded-card border p-6">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
        <span className="sr-only">{t('state.loading')}</span>
      </div>
    );
  }
  if (me.isError) {
    return (
      <ErrorState
        title={t('security.loadFailed')}
        retryLabel={t('state.error.retry')}
        onRetry={() => void me.refetch()}
        headingLevel={2}
      />
    );
  }

  const { mfa, user } = me.data;
  const account = user.email ?? user.username;
  const left = formatNumber(mfa.recoveryCodesRemaining, { locale });

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-3">
          <CardTitle>
            <h2>{t('security.mfa.title')}</h2>
          </CardTitle>
          <StatusBadge tone={mfa.enabled ? 'success' : 'neutral'}>
            {mfa.enabled ? t('security.mfa.on') : t('security.mfa.off')}
          </StatusBadge>
        </div>
        <CardDescription>{t('security.mfa.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {mfa.enabled ? (
          mfa.recoveryCodesRemaining <= LOW_CODES ? (
            <InlineAlert tone="warning">{t('security.mfa.codesLow', { count: left })}</InlineAlert>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('security.mfa.codesLeft', { count: left })}
            </p>
          )
        ) : null}
        <div className="flex flex-wrap gap-2">
          {mfa.enabled ? (
            <>
              <Button type="button" variant="outline" onClick={() => setOpen('regenerate')}>
                {t('security.mfa.regenerate')}
              </Button>
              <Button type="button" variant="outline" onClick={() => setOpen('disable')}>
                {t('security.mfa.turnOff')}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={() => setOpen('setup')}>
              {t('security.mfa.turnOn')}
            </Button>
          )}
        </div>
      </CardContent>
      <MfaSetupDialog {...dialog('setup')} account={account} />
      <RegenerateCodesDialog {...dialog('regenerate')} account={account} />
      <DisableMfaDialog {...dialog('disable')} />
    </Card>
  );
}
