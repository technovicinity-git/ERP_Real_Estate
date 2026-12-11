// Run one report (P2-15). The API checks `report.<key>` and the user's data scope.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { ReportRunner } from '../../../../features/reports/ReportRunner';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <ReportRunner reportKey={key} />;
}
