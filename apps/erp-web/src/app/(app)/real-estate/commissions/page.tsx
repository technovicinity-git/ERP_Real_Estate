// Agent commissions (P5-13), menu Real estate ▸ Commissions.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { CommissionsList } from '../../../../features/real-estate/agents/CommissionsList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.commission.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="re.commission.read">
      <CommissionsList />
    </RequirePermission>
  );
}
