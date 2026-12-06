// Unit availability grid (P5-04), menu Real estate ▸ Units.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { AvailabilityGrid } from '../../../../features/real-estate/AvailabilityGrid';
import { getRequestLocale } from '../../../../lib/locale';

interface Props {
  searchParams: Promise<{ project?: string; building?: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.grid.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ searchParams }: Props) {
  const { project, building } = await searchParams;
  return (
    <RequirePermission permission="re.unit.read">
      <AvailabilityGrid
        {...(project ? { projectId: project } : {})}
        {...(building ? { building } : {})}
      />
    </RequirePermission>
  );
}
