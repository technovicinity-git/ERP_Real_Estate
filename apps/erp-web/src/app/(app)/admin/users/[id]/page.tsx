// UserDetail (P1-04b, 09 §2.6). The API checks every request; this guard only spares the user a
// screen they can't use.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { UserDetail } from '../../../../../features/admin/users/UserDetail';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.users.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="core.user.read">
      <UserDetail id={id} />
    </RequirePermission>
  );
}
