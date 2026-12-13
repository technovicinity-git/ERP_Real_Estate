// Platform settings of the client (P2-08/P2-11): module settings and optional features. Each
// module's settings need `setting.<module>` (the API filters them); the menu item needs
// `menu.admin.settings`.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { Settings } from '../../../../features/settings/Settings';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.settings.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.admin.settings">
      <Settings />
    </RequirePermission>
  );
}
