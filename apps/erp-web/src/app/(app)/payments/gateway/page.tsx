// Gateway set-up (P8-04), menu Online payments ▸ Gateway set-up: the SSLCommerz store, this ERP's address, the clearing and charges accounts, Test connection.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { GatewaySetup } from '../../../../features/payments/GatewaySetup';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('pay.gateway.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <GatewaySetup />;
}
