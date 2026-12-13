// Construction progress, milestones and budget vs actual (P5-14), menu Real estate ▸ Construction.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { ConstructionPage } from '../../../../features/real-estate/construction/ConstructionPage';
import { getRequestLocale } from '../../../../lib/locale';

interface Props {
  searchParams: Promise<{ project?: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.construction.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ searchParams }: Props) {
  const { project } = await searchParams;
  return (
    <RequirePermission permission="re.construction.read">
      <ConstructionPage {...(project ? { projectId: project } : {})} />
    </RequirePermission>
  );
}
