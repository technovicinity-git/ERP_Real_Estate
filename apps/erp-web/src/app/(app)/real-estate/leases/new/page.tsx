// A new lease (P5-15): drafted in the generic form, then opened on the lease page.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { NewLease } from '../../../../../features/real-estate/rental/NewLease';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.lease.new')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="re.lease.create">
      <NewLease />
    </RequirePermission>
  );
}
