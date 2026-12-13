'use client';
// Roles (wireframe core-access-control.md §2.4): who holds what, last change, and the role
// actions — create, clone, activate/deactivate, delete (only when unused, never Super Admin).
import { useCan, useDeleteRole, useRoles, useUpdateRole } from '@nexus/api-client';
import type { RoleSummary } from '@nexus/contracts';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  ConfirmDialog,
  DateText,
  EmptyState,
  PageHeader,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { ErrorAlert, QueryState, useLabel } from '../common';
import { ImportRoleDialog } from './ImportRoleDialog';
import { RoleFormDialog } from './RoleFormDialog';

export function RolesList() {
  const { t, locale } = useI18n();
  const label = useLabel();
  const roles = useRoles();
  const canCreate = useCan('core.role.create');
  const canUpdate = useCan('core.role.update');
  const canDelete = useCan('core.role.delete');
  const canImport = useCan('core.role.import');
  const [importing, setImporting] = useState(false);
  const update = useUpdateRole();
  const remove = useDeleteRole();
  const [form, setForm] = useState<
    { mode: 'create' } | { mode: 'clone'; role: RoleSummary } | null
  >(null);
  const [deleting, setDeleting] = useState<RoleSummary | null>(null);

  const deleteBlocked = (r: RoleSummary) =>
    r.isSystem ? t('admin.roles.systemReadOnly') : r.usersCount > 0 ? t('admin.roles.inUse') : null;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('admin.roles.title')}
        description={t('admin.roles.description')}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/admin/roles/compare">{t('admin.compare.action')}</Link>
            </Button>
            {canImport ? (
              <Button variant="outline" onClick={() => setImporting(true)}>
                {t('admin.import.action')}
              </Button>
            ) : null}
          </>
        }
        primaryAction={
          canCreate ? (
            <Button onClick={() => setForm({ mode: 'create' })}>{t('admin.roles.new')}</Button>
          ) : undefined
        }
      />
      <ErrorAlert error={update.error ?? remove.error} />
      <QueryState
        isPending={roles.isPending}
        error={roles.error}
        onRetry={() => void roles.refetch()}
      >
        {roles.data?.items.length ? (
          <div className="rounded-card border bg-surface">
            <Table aria-label={t('admin.roles.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('admin.roles.col.role')}</TableHead>
                  <TableHead scope="col">{t('admin.roles.col.users')}</TableHead>
                  <TableHead scope="col">{t('admin.roles.col.status')}</TableHead>
                  <TableHead scope="col">{t('admin.roles.col.changed')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('admin.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roles.data.items.map((r) => {
                  const blocked = deleteBlocked(r);
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link
                          href={`/admin/roles/${r.id}`}
                          className="rounded-control font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {label(r.name)}
                        </Link>
                        <div className="font-mono text-xs text-muted-foreground">{r.key}</div>
                      </TableCell>
                      <TableCell>{formatNumber(r.usersCount, { locale })}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {r.isSuperAdmin ? (
                            <StatusBadge tone="info">{t('admin.roles.superAdmin')}</StatusBadge>
                          ) : null}
                          <StatusBadge tone={r.active ? 'success' : 'neutral'}>
                            {r.active ? t('admin.roles.active') : t('admin.roles.inactive')}
                          </StatusBadge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <DateText value={r.updatedAt} locale={locale} mode="relative" />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap justify-end gap-1">
                          {canCreate && !r.isSuperAdmin ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={t('admin.roles.cloneNamed', { role: label(r.name) })}
                              onClick={() => setForm({ mode: 'clone', role: r })}
                            >
                              {t('admin.roles.clone')}
                            </Button>
                          ) : null}
                          {canUpdate && !r.isSystem ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={update.isPending}
                              onClick={() =>
                                update.mutate(
                                  { id: r.id, active: !r.active },
                                  {
                                    onSuccess: () =>
                                      toast.success(
                                        r.active
                                          ? t('admin.roles.deactivated')
                                          : t('admin.roles.activated'),
                                      ),
                                  },
                                )
                              }
                            >
                              {r.active ? t('admin.roles.deactivate') : t('admin.roles.activate')}
                            </Button>
                          ) : null}
                          {canDelete ? (
                            blocked ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  {/* aria-disabled, not disabled: it stays focusable, so keyboard
                                      and screen-reader users get the reason too. */}
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-disabled="true"
                                    className="cursor-not-allowed opacity-50"
                                    onClick={(e) => e.preventDefault()}
                                  >
                                    {t('admin.roles.delete')}
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{blocked}</TooltipContent>
                              </Tooltip>
                            ) : (
                              <Button variant="ghost" size="sm" onClick={() => setDeleting(r)}>
                                {t('admin.roles.delete')}
                              </Button>
                            )
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <EmptyState headingLevel={2} title={t('admin.roles.empty')} />
        )}
      </QueryState>
      {form ? (
        <RoleFormDialog
          open
          onOpenChange={(o) => !o && setForm(null)}
          {...(form.mode === 'clone' ? { cloneOf: form.role } : {})}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        tone="danger"
        title={t('admin.roles.deleteTitle', { role: label(deleting?.name) })}
        description={t('admin.roles.deleteDescription')}
        confirmLabel={t('admin.roles.delete')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          remove.mutateAsync(deleting!.id).then(() => {
            toast.success(t('admin.roles.deleted'));
          })
        }
      />
      <ImportRoleDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}
