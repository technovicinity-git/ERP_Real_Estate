// Financial reports (P4-07).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { FinancialReports } from '../../../../features/accounting/FinancialReports';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.reports">
      <FinancialReports />
    </RequirePermission>
  );
}
