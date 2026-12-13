// Group projects (P5b-05), menu Group housing ▸ Group projects.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { GroupProjectsList } from '../../../../features/group-housing/GroupProjects';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.project.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.project.read">
      <GroupProjectsList />
    </RequirePermission>
  );
}
