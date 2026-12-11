// Portal invitation: the member sets their first password (P5b-12).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AuthFrame } from '../../../features/auth/AuthFrame';
import { InviteAcceptPage } from '../../../features/group-housing/Portal';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('portal.welcome')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <AuthFrame>
      <Suspense>
        <InviteAcceptPage />
      </Suspense>
    </AuthFrame>
  );
}
