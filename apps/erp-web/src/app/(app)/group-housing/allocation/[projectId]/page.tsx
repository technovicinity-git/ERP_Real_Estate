// Lottery, allocation register, handover and closure of a group project (P5b-11).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { AllocationPage } from '../../../../../features/group-housing/Allocation';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.pick.allocation')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <RequirePermission permission="gh.allocation.read">
      <AllocationPage projectId={projectId} />
    </RequirePermission>
  );
}
