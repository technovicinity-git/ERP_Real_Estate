// Setup checklist (P9-10): what a new client still has to configure; menu key `menu.admin.setup`.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { SetupChecklist } from '../../../../features/setup/SetupChecklist';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('setup.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.admin.setup">
      <SetupChecklist />
    </RequirePermission>
  );
}
