// Group housing report index (P5b-13), menu Group housing ▸ Reports: every group-housing report
// the user may run, each with what its figures cover.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { GroupHousingReports } from '../../../../features/group-housing/Overview';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.reports.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <GroupHousingReports />;
}
