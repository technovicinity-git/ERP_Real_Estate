'use client';
// Roles of a user, per company or in all companies (09 §2.5). Assigning checks separation of
// duties: a blocking conflict is explained here, warnings are shown after saving.
import {
  useAdminCompanies,
  useAssignRole,
  useCan,
  useRoles,
  useUnassignRole,
  useUserRoles,
} from '@nexus/api-client';
import type { AdminUserDetail, SodWarning } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InlineAlert,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useState } from 'react';
import { z } from 'zod';

import { SelectField, useZodForm } from '../../../lib/form';
import { announceWrite, ErrorAlert, QueryState, useLabel } from '../common';

const ALL = 'all';

const AssignSchema = z.object({
  roleId: z.string().min(1, 'admin.user.chooseRole'),
  companyId: z.string(),
});

export function SodWarnings({ warnings }: { warnings: readonly SodWarning[] }) {
  const { t } = useI18n();
  const label = useLabel();
  if (!warnings.length) return null;
  return (
    <InlineAlert tone="warning">
      {t('admin.sod.warned')}
      <ul className="mt-1 list-disc ps-5">
        {warnings.map((w) => (
          <li key={w.ruleId}>
            {label(w.name)}{' '}
            <span className="font-mono text-xs">
              ({w.permissionA} + {w.permissionB})
            </span>
          </li>
        ))}
      </ul>
    </InlineAlert>
  );
}

export function UserRolesTab({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const label = useLabel();
  const canAssign = useCan('core.role.assign');
  const assignments = useUserRoles(user.id);
  const roles = useRoles();
  const companies = useAdminCompanies();
  const assign = useAssignRole(user.id);
  const unassign = useUnassignRole(user.id);
  const [warnings, setWarnings] = useState<SodWarning[]>([]);
  const form = useZodForm(AssignSchema, { defaultValues: { roleId: '', companyId: ALL } });

  const submit = form.handleSubmit(({ roleId, companyId }) => {
    setWarnings([]);
    assign.mutate(
      { roleId, companyId: companyId === ALL ? null : companyId },
      {
        onSuccess: (res) => {
          setWarnings(res.warnings);
          form.reset({ roleId: '', companyId });
          announceWrite(res, t, 'admin.user.roleAssigned');
        },
      },
    );
  });

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t('admin.user.tab.roles')}</h2>
          </CardTitle>
          <CardDescription>{t('admin.user.rolesDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ErrorAlert error={unassign.error} />
          <QueryState
            isPending={assignments.isPending}
            error={assignments.error}
            onRetry={() => void assignments.refetch()}
          >
            {assignments.data?.items.length ? (
              <Table aria-label={t('admin.user.tab.roles')}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('admin.roles.col.role')}</TableHead>
                    <TableHead scope="col">{t('admin.user.where')}</TableHead>
                    {canAssign ? (
                      <TableHead scope="col">
                        <span className="sr-only">{t('admin.actions')}</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {assignments.data.items.map((a) => (
                    <TableRow key={`${a.roleId}:${a.companyId ?? ALL}`}>
                      <TableCell>
                        <span className="font-medium">{label(a.roleName)}</span>
                        {a.isSuperAdmin ? (
                          <StatusBadge tone="info" className="ms-2">
                            {t('admin.roles.superAdmin')}
                          </StatusBadge>
                        ) : null}
                      </TableCell>
                      <TableCell>{a.companyName ?? t('admin.user.allCompanies')}</TableCell>
                      {canAssign ? (
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={unassign.isPending || user.isSelf}
                            aria-label={t('admin.user.removeRoleNamed', {
                              role: label(a.roleName),
                            })}
                            onClick={() =>
                              unassign.mutate(
                                { roleId: a.roleId, companyId: a.companyId },
                                { onSuccess: () => toast.success(t('admin.user.roleRemoved')) },
                              )
                            }
                          >
                            {t('admin.user.removeRole')}
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState
                headingLevel={3}
                title={t('admin.user.noRoles')}
                description={t('admin.user.noRolesDescription')}
              />
            )}
          </QueryState>
          {user.isSelf && canAssign ? (
            <p className="text-sm text-muted-foreground">{t('admin.user.selfNote')}</p>
          ) : null}
        </CardContent>
      </Card>

      {canAssign ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t('admin.user.assignRole')}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
              <ErrorAlert error={assign.error} />
              <SodWarnings warnings={warnings} />
              <div className="flex flex-wrap items-end gap-3">
                <SelectField
                  form={form}
                  name="roleId"
                  label={t('admin.roles.col.role')}
                  placeholder={t('admin.user.chooseRole')}
                  className="min-w-56 flex-1"
                  options={(roles.data?.items ?? [])
                    .filter((r) => r.active)
                    .map((r) => ({ value: r.id, label: label(r.name) }))}
                />
                <SelectField
                  form={form}
                  name="companyId"
                  label={t('admin.user.where')}
                  className="min-w-56"
                  options={[
                    { value: ALL, label: t('admin.user.allCompanies') },
                    ...(companies.data?.items ?? []).map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
                <Button type="submit" disabled={assign.isPending}>
                  {assign.isPending ? t('admin.saving') : t('admin.user.assign')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
