import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LoginForm } from '../../../features/auth/LoginForm';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('auth.login.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function LoginPage() {
  // useSearchParams (next, expired) needs a Suspense boundary for static rendering.
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
