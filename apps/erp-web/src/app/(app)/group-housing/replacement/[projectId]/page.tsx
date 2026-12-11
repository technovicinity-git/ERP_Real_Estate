// Defaulters board and replacements of a group project (P5b-10).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { DefaultersPage } from '../../../../../features/group-housing/Replacement';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.pick.replacement')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <RequirePermission permission="gh.replacement.read">
      <DefaultersPage projectId={projectId} />
    </RequirePermission>
  );
}
