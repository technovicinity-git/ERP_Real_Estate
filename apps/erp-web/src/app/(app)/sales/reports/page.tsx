// Sales report index (P7-06), menu Sales ▸ Sales reports: every sales report the user may run,
// with what its figures cover.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { SalesReports } from '../../../../features/sales/SalesReports';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('sal.reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <SalesReports />;
}
