// What's new (P9-13, 14 §10): every release's notes, newest first, in the user's language.
// Every signed-in user may read them (no data).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { loadWhatsNew } from '../../../features/whats-new/content';
import { WhatsNewPage } from '../../../features/whats-new/WhatsNewPage';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('whatsNew.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page() {
  return <WhatsNewPage notes={await loadWhatsNew(await getRequestLocale())} />;
}
