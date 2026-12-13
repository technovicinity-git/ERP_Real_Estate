// Inventory report index (P6-02), menu Inventory ▸ Stock reports: stock balance and stock ledger
// with what their figures cover.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { StockReports } from '../../../../features/inventory/StockReports';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('inv.reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <StockReports />;
}
