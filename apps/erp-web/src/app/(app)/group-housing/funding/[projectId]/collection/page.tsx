// Monthly collection grid (P5b-08).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../../features/admin/common';
import { CollectionGridPage } from '../../../../../../features/group-housing/Funding';
import { getRequestLocale } from '../../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.fund.grid')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <RequirePermission permission="gh.deposit.read">
      <CollectionGridPage projectId={projectId} />
    </RequirePermission>
  );
}
