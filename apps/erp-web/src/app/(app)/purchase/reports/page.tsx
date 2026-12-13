// Purchase report index (P6-07), menu Purchase ▸ Purchase reports: every purchase report the user
// may run, with what its figures cover.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { PurchaseReports } from '../../../../features/purchase/PurchaseReports';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('pur.reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <PurchaseReports />;
}
