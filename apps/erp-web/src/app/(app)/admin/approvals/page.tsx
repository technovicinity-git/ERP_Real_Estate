// Access approvals (P1-04c, 09 §2.7): high-risk changes waiting for a second administrator.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { Approvals } from '../../../../features/admin/approvals/Approvals';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.approvals.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.role.read">
      <Approvals />
    </RequirePermission>
  );
}
