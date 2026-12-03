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
  FormField,
  Input,
  PageHeader,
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
  const [name, setName] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [mode, setMode] = useState<'warn' | 'block'>('block');
  const [errors, setErrors] = useState<{ name?: string; a?: string; b?: string }>({});
  const listId = useId();
  const modeLabel = useId();
  const known = (k: string) => all.some((p) => p.key === k.trim());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!name.trim()) found.name = t('admin.users.required');
    if (!known(a)) found.a = t('admin.overrides.unknownKey');
    if (!known(b)) found.b = t('admin.overrides.unknownKey');
    else if (a.trim() === b.trim()) found.b = t('admin.sod.samePermission');
    setErrors(found);
    if (Object.keys(found).length) return;
    create.mutate(
      { name: { en: name.trim() }, permissionA: a.trim(), permissionB: b.trim(), mode },
      {
        onSuccess: () => {
          toast.success(t('admin.sod.created'));
          onDone();
        },
      },
    );
  };

  const pick = (value: string, set: (v: string) => void, title: string, error?: string) => (
    <FormField
      label={title}
      hint={t('admin.overrides.permissionHint')}
      {...(error ? { error } : {})}
    >
      {(field) => (
        <Input
          {...field}
          list={listId}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </FormField>
  );

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <ErrorAlert error={create.error} />
      <FormField label={t('admin.sod.name')} {...(errors.name ? { error: errors.name } : {})}>
        {(field) => <Input {...field} value={name} onChange={(e) => setName(e.target.value)} />}
      </FormField>
      {pick(a, setA, t('admin.sod.permissionA'), errors.a)}
      {pick(b, setB, t('admin.sod.permissionB'), errors.b)}
      <datalist id={listId}>
        {all.map((p) => (
          <option key={p.key} value={p.key}>
            {label(p.label)}
          </option>
        ))}
      </datalist>
      <div className="flex w-48 flex-col gap-1.5">
        <span id={modeLabel} className="text-sm font-medium">
          {t('admin.sod.mode')}
        </span>
        <Select value={mode} onValueChange={(v) => setMode(v as 'warn' | 'block')}>
          <SelectTrigger aria-labelledby={modeLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="block">{t('admin.sod.block')}</SelectItem>
            <SelectItem value="warn">{t('admin.sod.warn')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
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
