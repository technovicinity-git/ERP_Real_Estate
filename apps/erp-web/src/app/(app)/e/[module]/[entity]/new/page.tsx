// Create a record of any metadata entity (P2-11).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { EntityRecordPage } from '../../../../../../features/metadata/EntityRecordPage';
import { getRequestLocale } from '../../../../../../lib/locale';

interface Params {
  params: Promise<{ module: string; entity: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('entity.new')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: Params) {
  const { module, entity } = await params;
  return <EntityRecordPage entityKey={`${module}.${entity}`} id={null} />;
}
