'use client';
// Shared pieces of the Access Control screens (09 §2.6, wireframe core-access-control.md).
import { isApiError, isNetworkError, usePermissions } from '@nexus/api-client';
import type { DataScope, HistoryEntry, Label, RbacWriteResponse } from '@nexus/contracts';
import { resolveText } from '@nexus/core-metadata';
import type { MessageKey, Translate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { DateText, EmptyState, ErrorState, InlineAlert, Skeleton, toast } from '@nexus/ui';
import type { ReactNode } from 'react';

import { useIsClient } from '../../lib/use-is-client';
import { AccessDeniedContent } from '../states/AccessDeniedContent';

/** Shows children only with the permission; the access-denied state otherwise (14 §6). */
export function RequirePermission({
  permission,
  children,
}: {
  permission: string;
  children: ReactNode;
}) {
  const { ready, has } = usePermissions();
  const { t } = useI18n();
  // The page can hydrate after the shell has already loaded /auth/me (its loading boundary
  // streams in later): render the server's skeleton until hydrated, or React reports a
  // mismatch (#418) whenever /auth/me wins that race.
  const hydrated = useIsClient();
  if (!ready || !hydrated) {
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <span className="sr-only">{t('state.loading')}</span>
      </div>
    );
  }
  return has(permission) ? children : <AccessDeniedContent />;
}

/**
 * After an RBAC write: "saved", or — when it came back held (202, 09 §2.7) — that it now
 * waits for a second administrator. Returns true when it was held.
 */
export function announceWrite(
  res: Pick<RbacWriteResponse, 'pending'>,
  t: Translate,
  saved: MessageKey = 'admin.saved',
): boolean {
  if (res.pending) {
    toast.info(t('admin.approval.sent'), { id: `pending-${res.pending.id}` });
    return true;
  }
  toast.success(t(saved));
  return false;
}

/** `{ en, bn }` in the current language (Bangla falls back to English). */
export function useLabel() {
  const { locale } = useI18n();
  return (label: Label | null | undefined) =>
    label ? resolveText({ en: label.en, ...(label.bn ? { bn: label.bn } : {}) }, locale) : '';
}

export const SCOPE_KEYS: Record<DataScope, MessageKey> = {
  self: 'admin.scope.self',
  own: 'admin.scope.own',
  team: 'admin.scope.team',
  branch: 'admin.scope.branch',
  project: 'admin.scope.project',
  company: 'admin.scope.company',
  all: 'admin.scope.all',
};

/** A plain-words message for an admin API error (14 §6); SoD blocks list the conflicts. */
export function adminErrorMessage(error: unknown, t: Translate): ReactNode {
  if (isNetworkError(error)) return t('errors.network');
  if (!isApiError(error)) return t('errors.unexpectedNoRef');
  const codes = new Set((error.details ?? []).map((d) => d.code));
  if (error.code === 'BUSINESS_RULE' && error.rule === 'sod_conflict') {
    return (
      <>
        {t('admin.errors.sodBlocked')}
        <ul className="mt-1 list-disc ps-5">
          {(error.details ?? []).map((d) => (
            <li key={d.message} className="font-mono text-xs">
              {d.message}
            </li>
          ))}
        </ul>
      </>
    );
  }
  if (codes.has('last_super_admin')) return t('admin.errors.lastSuperAdmin');
  if (codes.has('self_protection')) return t('admin.errors.selfProtection');
  if (codes.has('self_approval')) return t('admin.errors.selfApproval');
  if (codes.has('change_pending')) return t('admin.errors.changePending');
  if (codes.has('too_few_approvers')) return t('admin.errors.tooFewApprovers');
  if (codes.has('module_missing')) return t('admin.errors.moduleMissing');
  switch (error.code) {
    case 'VIEW_AS_READ_ONLY':
      return t('viewAs.blocked');
    case 'VERSION_CONFLICT':
      return t('admin.errors.stale');
    case 'DUPLICATE':
      return t('admin.errors.duplicate');
    case 'FIELD_FORBIDDEN':
      return t('admin.errors.fieldForbidden');
    case 'FORBIDDEN':
      return t('state.forbidden.description');
    case 'INVALID_STATE':
      return t('admin.errors.invalidState');
    case 'NOT_FOUND':
      return t('admin.errors.notFound');
    case 'VALIDATION_FAILED':
      return t('admin.errors.validation');
    default:
      return error.requestId
        ? t('errors.unexpected', { ref: error.requestId })
        : t('errors.unexpectedNoRef');
  }
}

export function ErrorAlert({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  return <InlineAlert tone="danger">{adminErrorMessage(error, t)}</InlineAlert>;
}

/** Loading / error wrapper for a query-backed section. */
export function QueryState({
  isPending,
  error,
  onRetry,
  children,
}: {
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (isPending) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2 py-2">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-full" />
        <span className="sr-only">{t('state.loading')}</span>
      </div>
    );
  }
  if (error) {
    return (
      <ErrorState
        title={t('state.error.title')}
        description={adminErrorMessage(error, t)}
        retryLabel={t('state.error.retry')}
        onRetry={onRetry}
        headingLevel={2}
      />
    );
  }
  return children;
}

const HISTORY_ENTITY_KEYS: Record<string, MessageKey> = {
  role: 'admin.history.entity.role',
  role_permissions: 'admin.history.entity.rolePermissions',
  role_field_access: 'admin.history.entity.fieldAccess',
  user: 'admin.history.entity.user',
  user_roles: 'admin.history.entity.userRoles',
  user_permission_overrides: 'admin.history.entity.overrides',
  user_data_assignments: 'admin.history.entity.assignments',
  delegation: 'admin.history.entity.delegation',
  role_import: 'admin.history.entity.roleImport',
  role_export: 'admin.history.entity.roleExport',
};

/** Who changed what, when (09 §2.6 #10). Before/after are shown on request. */
export function HistoryList({ items }: { items: readonly HistoryEntry[] }) {
  const { t, locale } = useI18n();
  if (!items.length) {
    return <EmptyState title={t('admin.history.empty')} headingLevel={3} />;
  }
  return (
    <ol className="flex flex-col divide-y" aria-label={t('admin.history.title')}>
      {items.map((h) => (
        <li key={h.id} className="flex flex-col gap-1 py-3">
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-medium">
              {t(HISTORY_ENTITY_KEYS[h.entity ?? ''] ?? 'admin.history.entity.other')}
            </span>
            <span className="text-muted-foreground">
              {t('admin.history.by', { name: h.actor?.fullName ?? t('admin.history.system') })}
            </span>
            <DateText
              value={h.at}
              locale={locale}
              mode="datetime"
              className="text-muted-foreground"
            />
          </div>
          <details className="text-xs">
            <summary className="w-fit cursor-pointer rounded-control text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t('admin.history.details')}
            </summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div>
                <p className="font-medium">{t('admin.history.before')}</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-control bg-surface-muted p-2 whitespace-pre-wrap">
                  {JSON.stringify(h.before, null, 2) ?? '—'}
                </pre>
              </div>
              <div>
                <p className="font-medium">{t('admin.history.after')}</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-control bg-surface-muted p-2 whitespace-pre-wrap">
                  {JSON.stringify(h.after, null, 2) ?? '—'}
                </pre>
              </div>
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}
