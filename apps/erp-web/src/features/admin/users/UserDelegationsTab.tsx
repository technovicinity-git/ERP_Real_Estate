'use client';
// Delegation (09 §2.5, wireframe §2.3, P1-04c): a user passes their approvals or their roles
// to someone else for a date range (leave cover). Lists what this user gave and received,
// creates one from this user, and revokes. SoD applies to the delegate; high-risk
// permissions wait for a second administrator.
import {
  useAdminUsers,
  useCan,
  useCreateDelegation,
  useDelegations,
  useRevokeDelegation,
  useUserRoles,
} from '@nexus/api-client';
import type { AdminUserDetail, Delegation } from '@nexus/contracts';
import { toBusinessDate } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { useSessionStore } from '@nexus/stores';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  DateText,
  Input,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useId } from 'react';
import { Controller } from 'react-hook-form';
import { z } from 'zod';

import { Field, fieldError, SelectField, useZodForm } from '../../../lib/form';
import { announceWrite, ErrorAlert, QueryState, useLabel } from '../common';

const STATUS: Record<Delegation['status'], { key: MessageKey; tone: string }> = {
  upcoming: { key: 'admin.delegate.status.upcoming', tone: 'info' },
  active: { key: 'admin.delegate.status.active', tone: 'success' },
  ended: { key: 'admin.delegate.status.ended', tone: 'neutral' },
  revoked: { key: 'admin.delegate.status.revoked', tone: 'neutral' },
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const DelegationSchema = z
  .object({
    toUserId: z.string().min(1, 'form.required'),
    kind: z.enum(['approvals', 'roles']),
    allRoles: z.boolean(),
    roleIds: z.array(z.string()),
    startsOn: z.string().regex(ISO_DATE, 'admin.delegate.dateInvalid'),
    endsOn: z.string().regex(ISO_DATE, 'admin.delegate.dateInvalid'),
    reason: z.string().trim().min(1, 'form.required').max(500, 'form.invalid'),
  })
  .refine((v) => v.endsOn >= v.startsOn, {
    path: ['endsOn'],
    message: 'admin.delegate.endBeforeStart',
  })
  .refine((v) => v.allRoles || v.roleIds.length > 0, {
    path: ['roleIds'],
    message: 'admin.delegate.rolesRequired',
  });

export function UserDelegationsTab({ user }: { user: AdminUserDetail }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const list = useDelegations(user.id);
  const canDelegate = useCan('core.rbac.delegate');
  const revoke = useRevokeDelegation();

  return (
    <div className="flex flex-col gap-4">
      <QueryState isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t('admin.delegate.title')}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ErrorAlert error={revoke.error} />
            {list.data?.items.length ? (
              <div className="relative overflow-x-auto">
                <Table aria-label={t('admin.delegate.title')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t('admin.delegate.from')}</TableHead>
                      <TableHead scope="col">{t('admin.delegate.to')}</TableHead>
                      <TableHead scope="col">{t('admin.delegate.what')}</TableHead>
                      <TableHead scope="col">{t('admin.delegate.dates')}</TableHead>
                      <TableHead scope="col">{t('admin.roles.col.status')}</TableHead>
                      <TableHead scope="col">
                        <span className="sr-only">{t('admin.actions')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.data.items.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell>{d.fromUser.fullName}</TableCell>
                        <TableCell>{d.toUser.fullName}</TableCell>
                        <TableCell>
                          {d.kind === 'approvals'
                            ? t('admin.delegate.kind.approvals')
                            : t('admin.delegate.kind.roles')}
                          {d.roles ? (
                            <span className="block text-xs text-muted-foreground">
                              {d.roles.map((r) => label(r.name)).join(', ')}
                            </span>
                          ) : null}
                          <span className="block text-xs text-muted-foreground">{d.reason}</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <DateText value={d.startsOn} locale={locale} mode="date" /> –{' '}
                          <DateText value={d.endsOn} locale={locale} mode="date" />
                        </TableCell>
                        <TableCell>
                          <StatusBadge tone={STATUS[d.status].tone}>
                            {t(STATUS[d.status].key)}
                          </StatusBadge>
                        </TableCell>
                        <TableCell>
                          {canDelegate && (d.status === 'active' || d.status === 'upcoming') ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={revoke.isPending}
                              aria-label={t('admin.delegate.revokeNamed', {
                                name: d.toUser.fullName,
                              })}
                              onClick={() =>
                                revoke.mutate(d.id, {
                                  onSuccess: () => toast.success(t('admin.delegate.revoked')),
                                })
                              }
                            >
                              {t('admin.delegate.revoke')}
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('admin.delegate.none')}</p>
            )}
          </CardContent>
        </Card>
      </QueryState>
      {canDelegate && !user.isSelf ? <NewDelegation user={user} /> : null}
    </div>
  );
}

function NewDelegation({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const label = useLabel();
  const companyId = useSessionStore((s) => s.companyId);
  const people = useAdminUsers(companyId, { status: 'active', pageSize: 200 });
  const roles = useUserRoles(user.id);
  const create = useCreateDelegation();
  const rolesId = useId();
  const today = toBusinessDate(new Date(), 'Asia/Dhaka');
  const form = useZodForm(DelegationSchema, {
    defaultValues: {
      toUserId: '',
      kind: 'approvals',
      allRoles: true,
      roleIds: [],
      startsOn: today,
      endsOn: today,
      reason: '',
    },
  });
  const allRoles = form.watch('allRoles');
  const ownRoles = [
    ...new Map(
      (roles.data?.items ?? []).filter((r) => !r.isSuperAdmin).map((r) => [r.roleId, r]),
    ).values(),
  ];

  const submit = form.handleSubmit((v) => {
    create.mutate(
      {
        fromUserId: user.id,
        toUserId: v.toUserId,
        kind: v.kind,
        roleIds: v.allRoles ? null : v.roleIds,
        startsOn: v.startsOn,
        endsOn: v.endsOn,
        reason: v.reason,
      },
      {
        onSuccess: (res) => {
          announceWrite(res, t, 'admin.delegate.created');
          form.reset();
        },
      },
    );
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('admin.delegate.new', { name: user.fullName ?? user.username ?? '' })}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <ErrorAlert error={create.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              form={form}
              name="toUserId"
              label={t('admin.delegate.to')}
              placeholder={t('admin.delegate.pickPerson')}
              options={(people.data?.data ?? [])
                .filter((p) => p.id !== user.id)
                .map((p) => ({ value: p.id, label: p.fullName ?? p.username ?? p.id }))}
            />
            <SelectField
              form={form}
              name="kind"
              label={t('admin.delegate.what')}
              options={[
                { value: 'approvals', label: t('admin.delegate.kind.approvals') },
                { value: 'roles', label: t('admin.delegate.kind.roles') },
              ]}
            />
            <Field form={form} name="startsOn" label={t('admin.delegate.startsOn')}>
              {(f) => <Input {...f} type="date" />}
            </Field>
            <Field form={form} name="endsOn" label={t('admin.delegate.endsOn')}>
              {(f) => <Input {...f} type="date" />}
            </Field>
          </div>
          <Controller
            control={form.control}
            name="allRoles"
            render={({ field }) => (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  ref={field.ref}
                  checked={field.value}
                  onCheckedChange={(on) => field.onChange(on === true)}
                />
                {t('admin.delegate.allRoles')}
              </label>
            )}
          />
          {!allRoles ? (
            <Controller
              control={form.control}
              name="roleIds"
              render={({ field }) => (
                <div role="group" aria-labelledby={rolesId} className="flex flex-col gap-1.5">
                  <span id={rolesId} className="text-sm font-medium">
                    {t('admin.delegate.roles')}
                  </span>
                  {ownRoles.map((r) => (
                    <label key={r.roleId} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={field.value.includes(r.roleId)}
                        onCheckedChange={(on) =>
                          field.onChange(
                            on
                              ? [...field.value, r.roleId]
                              : field.value.filter((x) => x !== r.roleId),
                          )
                        }
                      />
                      {label(r.roleName)}
                    </label>
                  ))}
                  {fieldError(form, 'roleIds') ? (
                    <p className="text-xs font-medium text-danger">{fieldError(form, 'roleIds')}</p>
                  ) : null}
                </div>
              )}
            />
          ) : null}
          <Field form={form} name="reason" label={t('admin.delegate.reason')}>
            {(f) => <Input {...f} />}
          </Field>
          <div>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? t('admin.saving') : t('admin.delegate.create')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
