// Report catalogue (P2-15).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { ReportsList } from '../../../features/reports/ReportsList';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <ReportsList />;
}
