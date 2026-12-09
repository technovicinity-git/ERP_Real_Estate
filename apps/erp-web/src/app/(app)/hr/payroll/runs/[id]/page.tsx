// A payroll run (P7-05): compute, review payslips, approve, post, bank advice, mark paid.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { PayrollRun } from '../../../../../../features/hr/PayrollRun';
import { getRequestLocale } from '../../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('hr.payroll.runTitle')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PayrollRun id={id} />;
}
