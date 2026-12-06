'use client';
// The receive-payment page heading (one h1).
import { useI18n } from '@nexus/i18n/react';
import { PageHeader } from '@nexus/ui';

export function PageTitle() {
  const { t } = useI18n();
  return <PageHeader title={t('re.collection.receive')} />;
}
