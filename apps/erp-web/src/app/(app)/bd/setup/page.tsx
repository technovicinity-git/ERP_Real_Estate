// Tax setup (P8-01, P8-03), menu Tax compliance ▸ Tax setup: VDS / TDS not yet deposited, how
// property sales carry VAT, the rates and supplier profiles, loading the standard rates.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { TaxSetup } from '../../../../features/bd/TaxSetup';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('bd.setup.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <TaxSetup />;
}
