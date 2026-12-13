// Member portal: installments, ledger and receipts (P5b-12).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { PortalInstallmentsPage } from '../../../../features/group-housing/Portal';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('portal.tab.installments')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <PortalInstallmentsPage />;
}
