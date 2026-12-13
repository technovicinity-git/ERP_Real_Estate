// Lottery & allocation (P5b-11), menu Group housing ▸ Lottery & allocation: the group projects.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { ProjectPicker } from '../../../../features/group-housing/Planning';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.pick.allocation')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.allocation.read">
      <ProjectPicker section="allocation" />
    </RequirePermission>
  );
}
