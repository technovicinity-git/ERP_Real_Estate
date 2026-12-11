'use client';
// Route error content (14 §6): ErrorState with retry and a support reference. Rendered by
// app/error.tsx (outside the shell) and app/(console)/error.tsx (inside the shell's <main>).
import { useI18n } from '@nexus/i18n/react';
import { ErrorState } from '@nexus/ui';

export interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export function ErrorContent({ error, reset }: ErrorPageProps) {
  const { t } = useI18n();
  return (
    <ErrorState
      headingLevel={1}
      title={t('state.error.title')}
      description={t('state.error.description')}
      reference={error.digest ? t('state.error.reference', { ref: error.digest }) : undefined}
      onRetry={reset}
      retryLabel={t('state.error.retry')}
    />
  );
}
