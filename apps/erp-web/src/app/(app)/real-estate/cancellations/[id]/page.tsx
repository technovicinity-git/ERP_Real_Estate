// A cancellation and its refunds (P5-12).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { CancellationPage } from '../../../../../features/real-estate/cancellations/CancellationPage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.after.cancellations')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <RequirePermission permission="re.cancellation.read">
      <CancellationPage id={id} />
    </RequirePermission>
  );
}
