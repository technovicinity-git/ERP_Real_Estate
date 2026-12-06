// Posting-account mappings (P4-06).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { AccountMappings } from '../../../../features/accounting/AccountMappings';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.mappings.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.mappings">
      <AccountMappings />
    </RequirePermission>
  );
}
