// After the gateway (P8-04), /pay/result?t=<tran id>: how the payment ended, its money receipt.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AuthFrame } from '../../../features/auth/AuthFrame';
import { PayResult } from '../../../features/payments/PayPage';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('pay.result.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <AuthFrame>
      <Suspense>
        <PayResult />
      </Suspense>
    </AuthFrame>
  );
}
