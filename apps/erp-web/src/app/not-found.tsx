// 404 page (14 §6). Same language rules as every page.
import { getTranslator } from '@nexus/i18n';
import { Button } from '@nexus/ui';
import Link from 'next/link';

import { getRequestLocale } from '../lib/locale';

export default async function NotFound() {
  const t = await getTranslator(await getRequestLocale());
  return (
    <main id="main" className="mx-auto max-w-5xl px-4 py-16">
      <h1 className="text-2xl font-semibold">{t('state.notFound.title')}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">{t('state.notFound.description')}</p>
      <Button asChild className="mt-6">
        <Link href="/">{t('state.notFound.home')}</Link>
      </Button>
    </main>
  );
}
