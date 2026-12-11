'use client';
// Console home (P3-01): who is signed in and what their role opens. The work areas (clients,
// instances, subscriptions, licenses…) arrive with P3-02 onwards and appear in the sidebar.
import { VENDOR_PERMISSIONS } from '@nexus/control-contracts';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Badge, EmptyState, PageHeader, Skeleton } from '@nexus/ui';

import { useVendorMe } from '../auth/hooks';

export function Overview() {
  const { t, locale } = useI18n();
  const me = useVendorMe();
  if (!me.data) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-80" />
      </div>
    );
  }
  const { user, permissions } = me.data;
  const areas = [
    ...new Set(VENDOR_PERMISSIONS.filter((p) => permissions.includes(p.key)).map((p) => p.area)),
  ];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader
        title={t('cp.overview.title')}
        description={t('cp.overview.welcome', { name: user.name })}
        status={<Badge variant="secondary">{t(`cp.role.${user.role}`)}</Badge>}
      />
      <EmptyState
        title={t('cp.overview.empty.title')}
        description={t('cp.overview.empty.description', {
          count: formatNumber(areas.length, { locale }),
        })}
      />
    </div>
  );
}
