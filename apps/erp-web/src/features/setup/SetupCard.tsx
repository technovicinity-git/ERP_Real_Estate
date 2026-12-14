'use client';
// Onboarding on the home page (P9-13, 14 §14): until every required setup step is done, someone
// who may open the setup checklist (`menu.admin.setup`) sees how far setup has come and the next
// step, with a link to the checklist. Nothing is shown to anyone else, or once setup is done.
import { usePermissions, useSetupChecklist } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { buttonVariants, Card, CardContent, CardHeader, CardTitle, cn } from '@nexus/ui';
import Link from 'next/link';

import { useIsClient } from '../../lib/use-is-client';
import { Progress, STEP_KEYS } from './SetupChecklist';

export function SetupCard() {
  const { t } = useI18n();
  const { ready, has } = usePermissions();
  // Not before hydration: /auth/me may already be cached, and the server rendered nothing.
  const hydrated = useIsClient();
  const allowed = hydrated && ready && has('menu.admin.setup');
  const list = useSetupChecklist({ enabled: allowed });
  const data = list.data;
  if (!allowed || !data || data.total === 0 || data.done >= data.total) return null;
  const next = data.steps.find((s) => !s.done && !s.optional);
  const nextKeys = next ? STEP_KEYS[next.key] : undefined;
  return (
    <Card className="mb-4" data-testid="setup-card">
      <CardHeader>
        <CardTitle>
          <h2>{t('setup.card.title')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Progress done={data.done} total={data.total} />
        {next ? (
          <p className="text-sm">
            {t('setup.card.next', { step: nextKeys ? t(nextKeys.title) : next.key })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {next ? (
            <Link href={next.href} className={buttonVariants({ size: 'sm' })}>
              {t('setup.card.doNext')}
            </Link>
          ) : null}
          <Link
            href="/admin/setup"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            {t('setup.card.open')}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
