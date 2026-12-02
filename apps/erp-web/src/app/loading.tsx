// Route-level loading state: Skeleton shaped like the page (14 §9 — no spinners).
import { getTranslator } from '@nexus/i18n';
import { Skeleton } from '@nexus/ui';

import { getRequestLocale } from '../lib/locale';

export default async function Loading() {
  const t = await getTranslator(await getRequestLocale());
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-5xl px-4 py-10">
      <span className="sr-only">{t('state.loading')}</span>
      <Skeleton className="h-8 w-64" />
      <Skeleton className="mt-3 h-4 w-full max-w-prose" />
      <Skeleton className="mt-2 h-4 w-2/3 max-w-prose" />
    </div>
  );
}
