// Generic list of any metadata entity (P2-11): /e/<module>/<entity>. The API checks access;
// the page renders what the metadata and the user's permissions allow.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { EntityListPage } from '../../../../../features/metadata/EntityListPage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Params {
  params: Promise<{ module: string; entity: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: t('app.name'), robots: { index: false } };
}

export default async function Page({ params }: Params) {
  const { module, entity } = await params;
  return <EntityListPage entityKey={`${module}.${entity}`} />;
}
