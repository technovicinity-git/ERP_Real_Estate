// Cancellations (P5-12), menu Real estate ▸ Cancellations.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { CancellationsList } from '../../../../features/real-estate/cancellations/CancellationsList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.after.cancellations')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="re.cancellation.read">
      <CancellationsList />
    </RequirePermission>
  );
}
