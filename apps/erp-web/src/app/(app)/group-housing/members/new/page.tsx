// Register a member (P5b-03).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RequirePermission } from '../../../../../features/admin/common';
import { RegisterMember } from '../../../../../features/group-housing/RegisterMember';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.member.registerTitle')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.member.create">
      <Suspense>
        <RegisterMember />
      </Suspense>
    </RequirePermission>
  );
}
