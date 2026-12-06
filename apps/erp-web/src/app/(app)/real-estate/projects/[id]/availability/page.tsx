// A project's availability grid (deep link `/real-estate/projects/:id/availability?building=A`).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../../features/admin/common';
import { AvailabilityGrid } from '../../../../../../features/real-estate/AvailabilityGrid';
import { getRequestLocale } from '../../../../../../lib/locale';

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ building?: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.grid.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params, searchParams }: Props) {
  const { id } = await params;
  const { building } = await searchParams;
  return (
    <RequirePermission permission="re.unit.read">
      <AvailabilityGrid projectId={id} {...(building ? { building } : {})} />
    </RequirePermission>
  );
}
