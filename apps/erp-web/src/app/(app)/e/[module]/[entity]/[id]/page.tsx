// One record of any metadata entity (P2-11): view/edit, history, attachments, comments.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { EntityRecordPage } from '../../../../../../features/metadata/EntityRecordPage';
import { getRequestLocale } from '../../../../../../lib/locale';

interface Params {
  params: Promise<{ module: string; entity: string; id: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: t('app.name'), robots: { index: false } };
}

export default async function Page({ params }: Params) {
  const { module, entity, id } = await params;
  if (!UUID.test(id)) notFound();
  return <EntityRecordPage entityKey={`${module}.${entity}`} id={id} />;
}
