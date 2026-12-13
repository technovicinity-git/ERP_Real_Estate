// Attendance import (P7-03), menu HR ▸ Import attendance: a device's CSV/Excel export matched to
// columns and written as the period's days; recent imports.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { AttendanceImport } from '../../../../../features/hr/AttendanceImport';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('hr.import.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <AttendanceImport />;
}
