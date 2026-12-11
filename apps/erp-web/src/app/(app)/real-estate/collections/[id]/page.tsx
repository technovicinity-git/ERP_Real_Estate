// A money receipt (P5-10).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { CollectionPage } from '../../../../../features/real-estate/collections/CollectionPage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.collection.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <RequirePermission permission="re.collection.read">
      <CollectionPage id={id} />
    </RequirePermission>
  );
}
