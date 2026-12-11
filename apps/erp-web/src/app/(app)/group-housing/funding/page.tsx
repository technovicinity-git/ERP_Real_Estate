// Joint accounts (P5b-08), menu Group housing ▸ Joint accounts: the group projects.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { ProjectPicker } from '../../../../features/group-housing/Planning';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.pick.funding')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.deposit.read">
      <ProjectPicker section="funding" />
    </RequirePermission>
  );
}
