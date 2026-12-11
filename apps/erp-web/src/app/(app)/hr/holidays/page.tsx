// Holidays and leave setup (P7-02), menu HR ▸ Holidays: the company's holidays of a year with the
// fixed-date template, the standard leave types and the accrual run.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { Holidays } from '../../../../features/hr/Holidays';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('hr.holidays.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <Holidays />;
}
