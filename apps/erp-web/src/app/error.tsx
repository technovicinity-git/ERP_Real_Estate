'use client';
// Route-level error state with retry and a support reference (14 §6).
import { useI18n } from '@nexus/i18n/react';
import { Button } from '@nexus/ui';

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  const { t } = useI18n();
  return (
    <main id="main" className="mx-auto max-w-5xl px-4 py-16" role="alert">
      <h1 className="text-2xl font-semibold">{t('state.error.title')}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">
        {t('state.error.description', { ref: error.digest ?? '—' })}
      </p>
      <Button className="mt-6" onClick={reset}>
        {t('state.error.retry')}
      </Button>
    </main>
  );
}
