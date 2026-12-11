// Payroll runs (P7-05), menu HR ▸ Payroll runs: the company's runs and "New run" with its checks.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { PayrollRuns } from '../../../../../features/hr/PayrollRuns';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('hr.payroll.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <PayrollRuns />;
}
