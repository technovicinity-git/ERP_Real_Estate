// Fixed assets and depreciation (P4-08).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { FixedAssets } from '../../../../features/accounting/FixedAssets';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.assets.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.assets">
      <FixedAssets />
    </RequirePermission>
  );
}
