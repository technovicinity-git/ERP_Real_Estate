'use client';
// Shared bits of the console screens: query states (skeleton / error with retry), API error text,
// status badges, short ids.
import { isApiError, isNetworkError } from '@nexus/api-client';
import type { MessageKey, Translate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Button, ErrorState, InlineAlert, Skeleton, StatusBadge } from '@nexus/ui';
import type { ReactNode } from 'react';

export function errorText(error: unknown, t: Translate): string {
  if (isNetworkError(error)) return t('errors.network');
  if (!isApiError(error)) return t('errors.unexpectedNoRef');
  switch (error.code) {
    case 'FORBIDDEN':
      return t('state.forbidden.description');
    case 'VERSION_CONFLICT':
      return t('cp.errors.stale');
    case 'DUPLICATE':
      return t('cp.errors.duplicate');
    case 'NOT_FOUND':
      return t('cp.errors.notFound');
    case 'VALIDATION_FAILED':
      return error.details?.length
        ? error.details.map((d) => d.message).join(' · ')
        : t('form.invalid');
    case 'BUSINESS_RULE':
    case 'INVALID_STATE':
      return error.message;
    default:
      return error.requestId
        ? t('errors.unexpected', { ref: error.requestId })
        : t('errors.unexpectedNoRef');
  }
}

export function ErrorAlert({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  return <InlineAlert tone="danger">{errorText(error, t)}</InlineAlert>;
}

/** Skeleton while loading, an error with retry, else the content. */
export function QueryBlock({
  isPending,
  error,
  onRetry,
  children,
  rows = 3,
}: {
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  children: ReactNode;
  rows?: number;
}) {
  const { t } = useI18n();
  if (isPending) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        <span className="sr-only">{t('state.loading')}</span>
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <ErrorState
        title={t('state.error.title')}
        description={errorText(error, t)}
        onRetry={onRetry}
        retryLabel={t('state.error.retry')}
      />
    );
  }
  return <>{children}</>;
}

const TONES: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  active: 'success',
  issued: 'info',
  pending: 'info',
  draft: 'neutral',
  suspended: 'warning',
  superseded: 'neutral',
  expired: 'warning',
  revoked: 'danger',
  retired: 'neutral',
  churned: 'neutral',
  cancelled: 'neutral',
  applied: 'success',
  rolledBack: 'warning',
  failed: 'danger',
};

export function StatusPill({ status }: { status: string }) {
  const { t } = useI18n();
  return (
    <StatusBadge tone={TONES[status] ?? 'neutral'}>
      {t(`cp.status.${status}` as MessageKey)}
    </StatusBadge>
  );
}

/** API codes are snake_case; translation key segments are lowerCamel. */
export const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export const shortId = (s: string | null | undefined, n = 12) =>
  s ? (s.length > n ? `${s.slice(0, n)}…` : s) : '—';

export function PermissionGate({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  return allowed ? <>{children}</> : null;
}

export function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={onClick}>
      {children}
    </Button>
  );
}
