import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { MfaChallengeForm } from '../../../../features/auth/MfaChallengeForm';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('auth.mfa.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function MfaPage() {
  return (
    <Suspense>
      <MfaChallengeForm />
    </Suspense>
  );
}
