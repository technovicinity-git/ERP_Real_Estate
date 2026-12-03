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
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { type FormEvent, useId, useMemo, useState } from 'react';

import { ErrorAlert, QueryState, SCOPE_KEYS, useLabel } from '../common';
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
  const [key, setKey] = useState('');
  const [effect, setEffect] = useState<'allow' | 'deny'>('allow');
  const [scope, setScope] = useState<DataScope>('company');
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  const [errors, setErrors] = useState<{ key?: string; reason?: string }>({});
  const [warnings, setWarnings] = useState<SodWarning[]>([]);
  const listId = useId();
  const effectLabel = useId();
  const scopeLabel = useId();

  const permissions = useMemo(
    () =>
      (catalog.data?.modules ?? []).flatMap((m) => [
        ...m.entities.flatMap((e) => e.permissions),
        ...m.resources,
      ]),
    [catalog.data],
  );
  const labelOf = (k: string) => label(permissions.find((p) => p.key === k)?.label) || k;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!permissions.some((p) => p.key === key.trim())) found.key = t('admin.overrides.unknownKey');
    if (!reason.trim()) found.reason = t('admin.users.required');
    setErrors(found);
    if (Object.keys(found).length) return;
    setWarnings([]);
    set.mutate(
      {
        key: key.trim(),
        effect,
        ...(effect === 'allow' ? { scope } : {}),
        reason: reason.trim(),
        expiresAt: expires ? new Date(`${expires}T23:59:59+06:00`).toISOString() : null,
      },
      {
        onSuccess: (res) => {
          setWarnings(res.warnings);
          setKey('');
          setReason('');
          setExpires('');
          toast.success(t('admin.saved'));
        },
      },
    );
  };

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
            <form noValidate onSubmit={submit} className="flex flex-col gap-3">
              <ErrorAlert error={set.error} />
              <SodWarnings warnings={warnings} />
              <FormField
                label={t('admin.overrides.permission')}
                hint={t('admin.overrides.permissionHint')}
                {...(errors.key ? { error: errors.key } : {})}
              >
                {(field) => (
                  <Input
                    {...field}
                    list={listId}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                  />
                )}
              </FormField>
              <datalist id={listId}>
                {permissions.map((p) => (
                  <option key={p.key} value={p.key}>
                    {label(p.label)}
                  </option>
                ))}
              </datalist>
              <div className="flex flex-wrap gap-3">
                <div className="flex w-44 flex-col gap-1.5">
                  <span id={effectLabel} className="text-sm font-medium">
                    {t('admin.overrides.effect')}
                  </span>
                  <Select value={effect} onValueChange={(v) => setEffect(v as 'allow' | 'deny')}>
                    <SelectTrigger aria-labelledby={effectLabel}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="allow">{t('admin.overrides.allow')}</SelectItem>
                      <SelectItem value="deny">{t('admin.overrides.deny')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {effect === 'allow' ? (
                  <div className="flex w-44 flex-col gap-1.5">
                    <span id={scopeLabel} className="text-sm font-medium">
                      {t('admin.roles.scope')}
                    </span>
                    <Select value={scope} onValueChange={(v) => setScope(v as DataScope)}>
                      <SelectTrigger aria-labelledby={scopeLabel}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STAFF_SCOPES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {t(SCOPE_KEYS[s])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                <FormField label={t('admin.overrides.until')} className="w-48">
                  {(field) => (
                    <Input
                      {...field}
                      type="date"
                      value={expires}
                      onChange={(e) => setExpires(e.target.value)}
                    />
                  )}
                </FormField>
              </div>
              <FormField
                label={t('admin.overrides.reason')}
                {...(errors.reason ? { error: errors.reason } : {})}
              >
                {(field) => (
                  <Input {...field} value={reason} onChange={(e) => setReason(e.target.value)} />
                )}
              </FormField>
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
