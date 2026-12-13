// Money receipts (P5-10), menu Real estate ▸ Collections.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { CollectionsList } from '../../../../features/real-estate/collections/CollectionsList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.collection.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="re.collection.read">
      <CollectionsList />
    </RequirePermission>
  );
}
