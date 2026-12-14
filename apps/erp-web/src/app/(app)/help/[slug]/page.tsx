// One help guide (P9-11), e.g. /help/collections#receive-payment.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { loadGuide } from '../../../../features/help/content';
import { GuideView } from '../../../../features/help/GuideView';
import { getRequestLocale } from '../../../../lib/locale';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = await getRequestLocale();
  const [t, guide] = await Promise.all([
    getTranslator(locale),
    loadGuide(locale, (await params).slug),
  ]);
  return {
    title: `${guide?.title ?? t('help.title')} · ${t('app.name')}`,
    robots: { index: false },
  };
}

export default async function Page({ params }: Props) {
  const guide = await loadGuide(await getRequestLocale(), (await params).slug);
  if (!guide) notFound();
  return (
    <GuideView
      title={guide.title}
      summary={guide.summary}
      sections={guide.sections}
      blocks={guide.blocks}
      locale={guide.locale}
    />
  );
}
