'use client';
// Separation of duties (09 §2.7, wireframe §2.7): pairs of permissions one person must not hold
// together. Block refuses the change; warn lets it through with a warning.
import {
  useAdminCatalog,
  useCan,
  useCreateSodRule,
  useDeleteSodRule,
  useSodRules,
  useUpdateSodRule,
} from '@nexus/api-client';
import type { SodRule } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  PageHeader,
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
import { ErrorAlert, QueryState, useLabel } from '../common';

function usePermissionLabels() {
  const catalog = useAdminCatalog();
  const label = useLabel();
  const all = useMemo(
    () =>
      (catalog.data?.modules ?? []).flatMap((m) => [
        ...m.entities.flatMap((e) => e.permissions),
        ...m.resources,
      ]),
    [catalog.data],
  );
  return {
    all,
    labelOf: (key: string) => label(all.find((p) => p.key === key)?.label) || key,
  };
}

export function SodRules() {
  const { t } = useI18n();
  const label = useLabel();
  const rules = useSodRules();
  const update = useUpdateSodRule();
  const remove = useDeleteSodRule();
  const canEdit = useCan('core.rbac.sod');
  const { labelOf } = usePermissionLabels();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<SodRule | null>(null);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('admin.sod.title')}
        description={t('admin.sod.description')}
        primaryAction={
          canEdit ? (
            <Button onClick={() => setCreating(true)}>{t('admin.sod.new')}</Button>
          ) : undefined
        }
      />
      <ErrorAlert error={update.error ?? remove.error} />
      <QueryState
        isPending={rules.isPending}
        error={rules.error}
        onRetry={() => void rules.refetch()}
      >
        {rules.data?.items.length ? (
          <div className="rounded-card border bg-surface">
            <Table aria-label={t('admin.sod.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('admin.sod.name')}</TableHead>
                  <TableHead scope="col">{t('admin.sod.pair')}</TableHead>
                  <TableHead scope="col">{t('admin.sod.mode')}</TableHead>
                  <TableHead scope="col">{t('admin.sod.active')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('admin.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{label(r.name)}</TableCell>
                    <TableCell>
                      <div>{labelOf(r.permissionA)}</div>
                      <div className="text-xs text-muted-foreground">{t('admin.sod.and')}</div>
                      <div>{labelOf(r.permissionB)}</div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone={r.mode === 'block' ? 'danger' : 'warning'}>
                        {r.mode === 'block' ? t('admin.sod.block') : t('admin.sod.warn')}
                      </StatusBadge>
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        aria-label={t('admin.sod.activeNamed', { rule: label(r.name) })}
                        checked={r.active}
                        disabled={!canEdit || update.isPending}
                        onCheckedChange={(on) => update.mutate({ id: r.id, active: on === true })}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      {canEdit ? (
                        <Button variant="ghost" size="sm" onClick={() => setDeleting(r)}>
                          {t('admin.sod.delete')}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <EmptyState
            headingLevel={2}
            title={t('admin.sod.empty')}
            description={t('admin.sod.emptyDescription')}
          />
        )}
      </QueryState>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('admin.sod.newTitle')}</DialogTitle>
            <DialogDescription>{t('admin.sod.newDescription')}</DialogDescription>
          </DialogHeader>
          <SodRuleForm onDone={() => setCreating(false)} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        tone="danger"
        title={t('admin.sod.deleteTitle')}
        description={t('admin.sod.deleteDescription')}
        confirmLabel={t('admin.sod.delete')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          remove.mutateAsync(deleting!.id).then(() => {
            toast.success(t('admin.sod.deleted'));
          })
        }
      />
    </div>
  );
}

function SodRuleForm({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const create = useCreateSodRule();
  const { all } = usePermissionLabels();
  const label = useLabel();
  const listId = useId();
  const schema = useMemo(() => {
    const known = new Set(all.map((p) => p.key));
    const key = z
      .string()
      .trim()
      .refine((k) => known.has(k), 'admin.overrides.unknownKey');
    return z
      .object({
        name: z.string().trim().min(1, 'form.required').max(200, 'form.invalid'),
        permissionA: key,
        permissionB: key,
        mode: z.enum(['warn', 'block']),
      })
      .refine((v) => v.permissionA !== v.permissionB, {
        path: ['permissionB'],
        message: 'admin.sod.samePermission',
      });
  }, [all]);
  const form = useZodForm(schema, {
    defaultValues: { name: '', permissionA: '', permissionB: '', mode: 'block' },
  });

  const submit = form.handleSubmit((v) => {
    create.mutate(
      {
        name: { en: v.name },
        permissionA: v.permissionA,
        permissionB: v.permissionB,
        mode: v.mode,
      },
      {
        onSuccess: () => {
          toast.success(t('admin.sod.created'));
          onDone();
        },
      },
    );
  });

  const pick = (name: 'permissionA' | 'permissionB', title: string) => (
    <Field form={form} name={name} label={title} hint={t('admin.overrides.permissionHint')}>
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
  );

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <ErrorAlert error={create.error} />
      <Field form={form} name="name" label={t('admin.sod.name')}>
        {(field) => <Input {...field} />}
      </Field>
      {pick('permissionA', t('admin.sod.permissionA'))}
      {pick('permissionB', t('admin.sod.permissionB'))}
      <datalist id={listId}>
        {all.map((p) => (
          <option key={p.key} value={p.key}>
            {label(p.label)}
          </option>
        ))}
      </datalist>
      <SelectField
        form={form}
        name="mode"
        label={t('admin.sod.mode')}
        className="w-48"
        options={[
          { value: 'block', label: t('admin.sod.block') },
          { value: 'warn', label: t('admin.sod.warn') },
        ]}
      />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? t('admin.saving') : t('admin.sod.create')}
        </Button>
      </DialogFooter>
    </form>
  );
}
