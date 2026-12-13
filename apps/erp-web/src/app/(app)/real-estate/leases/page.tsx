// Leases (P5-15), menu Real estate ▸ Leases.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { LeasesList } from '../../../../features/real-estate/rental/LeasesList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.lease.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="re.lease.read">
      <LeasesList />
    </RequirePermission>
  );
}
