// New payment link (P8-04), menu Online payments ▸ New payment link: find the sale or booking, what the link asks for, send it by SMS.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { NewPayLink } from '../../../../../features/payments/NewPayLink';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('pay.link.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <Suspense>
      <NewPayLink />
    </Suspense>
  );
}
