// SodRules (P1-04b, 09 §2.6). The API checks every request; this guard only spares the user a
// screen they can't use.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { SodRules } from '../../../../features/admin/sod/SodRules';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.sod.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.rbac.sod">
      <SodRules />
    </RequirePermission>
  );
}
