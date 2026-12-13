// Fiscal years and period locks (P4-01). The API checks every request; the guard spares a screen
// the user can't use.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { FiscalYears } from '../../../../features/accounting/FiscalYears';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.periods.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.periods">
      <FiscalYears />
    </RequirePermission>
  );
}
