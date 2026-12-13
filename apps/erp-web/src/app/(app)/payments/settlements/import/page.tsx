// Gateway settlement import (P8-05), menu Online payments ▸ Import settlement: the gateway's report matched to received payments and posted.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { SettlementImport } from '../../../../../features/payments/SettlementImport';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('pay.stl.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <SettlementImport />;
}
