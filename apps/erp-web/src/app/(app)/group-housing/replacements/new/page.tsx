// Replacement wizard (P5b-10): outgoing, incoming, settlement preview, review.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RequirePermission } from '../../../../../features/admin/common';
import { ReplacementWizard } from '../../../../../features/group-housing/Replacement';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.rep.wizardTitle')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.replacement.create">
      <Suspense>
        <ReplacementWizard />
      </Suspense>
    </RequirePermission>
  );
}
