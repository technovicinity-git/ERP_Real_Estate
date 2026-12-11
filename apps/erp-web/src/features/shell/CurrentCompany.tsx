'use client';
// "Current company: …" line for page headers. A skeleton until the tab's company is known.
import { useI18n } from '@nexus/i18n/react';
import { Skeleton } from '@nexus/ui';

import { useCurrentCompany } from './use-shell-data';

export function CurrentCompany() {
  const { t } = useI18n();
  const { company, ready } = useCurrentCompany();
  if (!ready) return <Skeleton aria-hidden="true" className="h-4 w-56" />;
  if (!company) return null;
  return (
    <span data-testid="current-company">{t('home.currentCompany', { company: company.name })}</span>
  );
}
