// Land unit sales (P5b-04), menu Group housing ▸ Land unit sales.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { UnitSalesList } from '../../../../features/group-housing/UnitSalesList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.sale.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.unit_sale.read">
      <UnitSalesList />
    </RequirePermission>
  );
}
