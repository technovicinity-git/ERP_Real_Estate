'use client';
// Permission denied (14 §6): unavailable actions are hidden, but a link opened directly
// lands here. Used by (app)/error.tsx for a FORBIDDEN API error, by /access-denied (where
// RBAC route guards will redirect, P1-04), and by screens directly.
import { useI18n } from '@nexus/i18n/react';
import { LockIcon } from '@nexus/icons';
import { Button, EmptyState } from '@nexus/ui';
import Link from 'next/link';

export function AccessDeniedContent({ reference }: { reference?: string | undefined }) {
  const { t } = useI18n();
  return (
    <EmptyState
      headingLevel={1}
      icon={<LockIcon size={32} />}
      title={t('state.forbidden.title')}
      description={
        <>
          {t('state.forbidden.description')}
          {reference ? (
            <span className="mt-2 block text-xs">
              {t('state.error.reference', { ref: reference })}
            </span>
          ) : null}
        </>
      }
      action={
        <Button asChild>
          <Link href="/">{t('state.notFound.home')}</Link>
        </Button>
      }
    />
  );
}
