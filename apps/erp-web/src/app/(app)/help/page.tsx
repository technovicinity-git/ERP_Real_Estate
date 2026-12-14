// Help (P9-11): the user guide and the admin guide in the user's language. Every signed-in user
// may read them (documentation, no data); the index leaves out guides for screens the user's
// menu doesn't have.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { loadAllGuides } from '../../../features/help/content';
import { HelpIndex } from '../../../features/help/HelpIndex';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('help.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page() {
  const guides = await loadAllGuides(await getRequestLocale());
  return (
    <HelpIndex
      guides={guides.map(({ slug, part, title, summary }) => ({ slug, part, title, summary }))}
    />
  );
}
