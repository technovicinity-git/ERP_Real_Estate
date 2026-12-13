// Sell land units in one step (P5b-04).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RequirePermission } from '../../../../../features/admin/common';
import { UnitSaleNew } from '../../../../../features/group-housing/UnitSaleNew';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.sale.newTitle')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="gh.unit_sale.create">
      <Suspense>
        <UnitSaleNew />
      </Suspense>
    </RequirePermission>
  );
}
