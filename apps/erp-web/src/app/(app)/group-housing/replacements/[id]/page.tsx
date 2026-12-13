// A member replacement (P5b-10): approval, refunds, transfer checklist.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { ReplacementPage } from '../../../../../features/group-housing/Replacement';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.rep.wizardTitle')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="gh.replacement.read">
      <ReplacementPage id={id} />
    </RequirePermission>
  );
}
