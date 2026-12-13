// Customer statement (P7-06), menu Sales ▸ Customer statement: a customer's invoices, credit
// notes and receipts for a period with a running balance and aging.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { CustomerStatement } from '../../../../features/sales/CustomerStatement';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('sal.stmt.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <CustomerStatement />;
}
