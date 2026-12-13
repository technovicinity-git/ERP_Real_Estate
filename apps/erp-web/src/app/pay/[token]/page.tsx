// The customer's pay page (P8-04), /pay/<token>: public, no sign-in (proxy and providers let
// /pay/ through). What is due and paying online through SSLCommerz.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { AuthFrame } from '../../../features/auth/AuthFrame';
import { PayPage } from '../../../features/payments/PayPage';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return {
    title: `${t('pay.page.title')} · ${t('app.name')}`,
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <AuthFrame>
      <PayPage token={token} />
    </AuthFrame>
  );
}
