// Group housing overview (P5b-13), menu Group housing ▸ Overview: the company dashboard
// `gh.company_home` — lifecycle pipeline, this month's collection and what needs attention.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { GroupHousingOverview } from '../../../../features/group-housing/Overview';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.overview.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <GroupHousingOverview />;
}
