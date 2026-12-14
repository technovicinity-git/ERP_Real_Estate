// One dashboard (P2-16). The API checks `dashboard.<key>` and each widget's report.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { DashboardView } from '../../../../features/dashboards/DashboardView';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('dashboard.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <DashboardView dashboardKey={key} headingLevel={1} />;
}
