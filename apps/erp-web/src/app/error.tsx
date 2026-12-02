'use client';
// Route-level error state (14 §6): ErrorState with retry and a support reference.
import { useI18n } from '@nexus/i18n/react';
import { ErrorState } from '@nexus/ui';

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  const { t } = useI18n();
  return (
    <main id="main" tabIndex={-1} className="outline-none">
      <ErrorState
        headingLevel={1}
        title={t('state.error.title')}
        description={t('state.error.description')}
        reference={error.digest ? t('state.error.reference', { ref: error.digest }) : undefined}
        onRetry={reset}
        retryLabel={t('state.error.retry')}
      />
    </main>
  );
}
