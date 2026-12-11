// Member portal: project progress (P5b-12).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { PortalProgressPage } from '../../../../features/group-housing/Portal';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('portal.progress')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <PortalProgressPage />;
}
