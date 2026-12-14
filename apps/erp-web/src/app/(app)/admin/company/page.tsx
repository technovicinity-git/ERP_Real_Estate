// Company profile (P9-10): what prints show about the company; reading needs
// `core.company.read`, saving `core.company.update`.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { CompanyProfile } from '../../../../features/setup/CompanyProfile';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('setup.company.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.company.read">
      <CompanyProfile />
    </RequirePermission>
  );
}
