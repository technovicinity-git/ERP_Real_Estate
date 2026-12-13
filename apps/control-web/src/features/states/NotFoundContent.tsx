// 404 content (14 §6): EmptyState with a way back home.
import { getTranslator } from '@nexus/i18n';
import { Button, EmptyState } from '@nexus/ui';
import Link from 'next/link';

import { getRequestLocale } from '../../lib/locale';

export async function NotFoundContent() {
  const t = await getTranslator(await getRequestLocale());
  return (
    <EmptyState
      headingLevel={1}
      title={t('state.notFound.title')}
      description={t('state.notFound.description')}
      action={
        <Button asChild>
          <Link href="/">{t('state.notFound.home')}</Link>
        </Button>
      }
    />
  );
}
