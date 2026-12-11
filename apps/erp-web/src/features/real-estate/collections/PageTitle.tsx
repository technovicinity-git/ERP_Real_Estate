'use client';
// The receive-payment page heading (one h1).
import { useI18n } from '@nexus/i18n/react';
import { BackLink, PageHeader } from '@nexus/ui';
import Link from 'next/link';

export function PageTitle() {
  const { t } = useI18n();
  return (
    <PageHeader
      breadcrumbs={
        <BackLink
          href="/real-estate/collections"
          label={t('re.collection.list')}
          linkComponent={Link}
        />
      }
      title={t('re.collection.receive')}
    />
  );
}
