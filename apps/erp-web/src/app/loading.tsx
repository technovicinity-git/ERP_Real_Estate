// Route-level loading state: a skeleton matching the page layout (14 §9 — no spinners).
import { getTranslator } from '@nexus/i18n';

import { getRequestLocale } from '../lib/locale';

export default async function Loading() {
  const t = await getTranslator(await getRequestLocale());
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-5xl px-4 py-10">
      <span className="sr-only">{t('state.loading')}</span>
      <div className="h-7 w-64 animate-pulse rounded-md bg-muted" />
      <div className="mt-3 h-4 w-full max-w-prose animate-pulse rounded-md bg-muted" />
      <div className="mt-2 h-4 w-2/3 max-w-prose animate-pulse rounded-md bg-muted" />
    </div>
  );
}
