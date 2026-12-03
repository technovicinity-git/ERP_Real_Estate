// RolesList (P1-04b, 09 §2.6). The API checks every request; this guard only spares the user a
// screen they can't use.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { RolesList } from '../../../../features/admin/roles/RolesList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.roles.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.role.read">
      <RolesList />
    </RequirePermission>
  );
}
