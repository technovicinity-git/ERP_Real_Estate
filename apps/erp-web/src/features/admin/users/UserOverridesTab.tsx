'use client';
// Single-permission exceptions for one user (09 §2.5): allow (with scope) or deny — deny always
// wins — with a reason and an optional end date.
import {
  useAdminCatalog,
  useCan,
  useRemoveOverride,
  useSetOverride,
  useUserOverrides,
} from '@nexus/api-client';
import type { AdminUserDetail, DataScope, SodWarning } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DateText,
  EmptyState,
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
import { useId, useMemo, useState } from 'react';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../../lib/form';
import { announceWrite, ErrorAlert, QueryState, SCOPE_KEYS, useLabel } from '../common';
import { STAFF_SCOPES } from '../matrix-model';
import { SodWarnings } from './UserRolesTab';

export function UserOverridesTab({ user }: { user: AdminUserDetail }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const canEdit = useCan('core.rbac.override');
  const overrides = useUserOverrides(user.id);
  const catalog = useAdminCatalog();
  const set = useSetOverride(user.id);
  const remove = useRemoveOverride(user.id);
  const [warnings, setWarnings] = useState<SodWarning[]>([]);
  const listId = useId();

  const permissions = useMemo(
    () =>
      (catalog.data?.modules ?? []).flatMap((m) => [
        ...m.entities.flatMap((e) => e.permissions),
        ...m.resources,
      ]),
    [catalog.data],
  );
  const labelOf = (k: string) => label(permissions.find((p) => p.key === k)?.label) || k;

  const schema = useMemo(() => {
    const known = new Set(permissions.map((p) => p.key));
    return z.object({
      key: z
        .string()
        .trim()
        .refine((k) => known.has(k), 'admin.overrides.unknownKey'),
      effect: z.enum(['allow', 'deny']),
      scope: z.enum(STAFF_SCOPES as [DataScope, ...DataScope[]]),
      /** Business date (YYYY-MM-DD) the override ends, Dhaka time; empty = no end. */
      expires: z.union([z.literal(''), z.iso.date('form.invalid')]),
      reason: z.string().trim().min(1, 'form.required').max(500, 'form.invalid'),
    });
  }, [permissions]);
  const empty = {
    key: '',
    effect: 'allow' as const,
    scope: 'company' as const,
    expires: '',
    reason: '',
  };
  const form = useZodForm(schema, { defaultValues: empty });
  const effect = form.watch('effect');

  const submit = form.handleSubmit((v) => {
    setWarnings([]);
    set.mutate(
      {
        key: v.key,
        effect: v.effect,
        ...(v.effect === 'allow' ? { scope: v.scope } : {}),
        reason: v.reason,
        expiresAt: v.expires ? new Date(`${v.expires}T23:59:59+06:00`).toISOString() : null,
      },
      {
        onSuccess: (res) => {
          setWarnings(res.warnings);
          form.reset(empty);
          announceWrite(res, t);
        },
      },
    );
  });

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t('admin.user.tab.overrides')}</h2>
          </CardTitle>
          <CardDescription>{t('admin.overrides.description')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ErrorAlert error={remove.error} />
          <QueryState
            isPending={overrides.isPending}
            error={overrides.error}
            onRetry={() => void overrides.refetch()}
          >
            {overrides.data?.items.length ? (
              <Table aria-label={t('admin.user.tab.overrides')}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('admin.overrides.permission')}</TableHead>
                    <TableHead scope="col">{t('admin.overrides.effect')}</TableHead>
                    <TableHead scope="col">{t('admin.overrides.reason')}</TableHead>
                    <TableHead scope="col">{t('admin.overrides.until')}</TableHead>
                    {canEdit ? (
                      <TableHead scope="col">
                        <span className="sr-only">{t('admin.actions')}</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overrides.data.items.map((o) => (
                    <TableRow key={o.key}>
                      <TableCell>
                        <div className="font-medium">{labelOf(o.key)}</div>
                        <div className="font-mono text-xs text-muted-foreground">{o.key}</div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge tone={o.effect === 'deny' ? 'danger' : 'success'}>
                          {o.effect === 'deny'
                            ? t('admin.overrides.deny')
                            : `${t('admin.overrides.allow')} · ${t(SCOPE_KEYS[o.scope ?? 'company'])}`}
                        </StatusBadge>
                      </TableCell>
                      <TableCell>{o.reason}</TableCell>
                      <TableCell>
                        {o.expiresAt ? (
                          <DateText value={o.expiresAt} locale={locale} />
                        ) : (
                          t('admin.overrides.noEnd')
                        )}
                      </TableCell>
                      {canEdit ? (
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('admin.overrides.removeNamed', {
                              permission: labelOf(o.key),
                            })}
                            disabled={remove.isPending}
                            onClick={() =>
                              remove.mutate(o.key, {
                                onSuccess: () => toast.success(t('admin.overrides.removed')),
                              })
                            }
                          >
                            {t('admin.overrides.remove')}
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState headingLevel={3} title={t('admin.overrides.empty')} />
            )}
          </QueryState>
        </CardContent>
      </Card>

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t('admin.overrides.add')}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
              <ErrorAlert error={set.error} />
              <SodWarnings warnings={warnings} />
              <Field
                form={form}
                name="key"
                label={t('admin.overrides.permission')}
                hint={t('admin.overrides.permissionHint')}
              >
                {(field) => (
                  <Input
                    {...field}
                    list={listId}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                  />
                )}
              </Field>
              <datalist id={listId}>
                {permissions.map((p) => (
                  <option key={p.key} value={p.key}>
                    {label(p.label)}
                  </option>
                ))}
              </datalist>
              <div className="flex flex-wrap gap-3">
                <SelectField
                  form={form}
                  name="effect"
                  label={t('admin.overrides.effect')}
                  className="w-44"
                  options={[
                    { value: 'allow', label: t('admin.overrides.allow') },
                    { value: 'deny', label: t('admin.overrides.deny') },
                  ]}
                />
                {effect === 'allow' ? (
                  <SelectField
                    form={form}
                    name="scope"
                    label={t('admin.roles.scope')}
                    className="w-44"
                    options={STAFF_SCOPES.map((s) => ({ value: s, label: t(SCOPE_KEYS[s]) }))}
                  />
                ) : null}
                <Field
                  form={form}
                  name="expires"
                  label={t('admin.overrides.until')}
                  className="w-48"
                >
                  {(field) => <Input {...field} type="date" />}
                </Field>
              </div>
              <Field form={form} name="reason" label={t('admin.overrides.reason')}>
                {(field) => <Input {...field} />}
              </Field>
              <div>
                <Button type="submit" disabled={set.isPending}>
                  {set.isPending ? t('admin.saving') : t('admin.overrides.save')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
