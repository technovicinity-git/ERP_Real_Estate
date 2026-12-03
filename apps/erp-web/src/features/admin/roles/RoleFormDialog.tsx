'use client';
// Create a role, or clone one (same permissions and field access, new key and name).
import { isApiError, useCloneRole, useCreateRole } from '@nexus/api-client';
import type { RoleSummary } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  toast,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { z } from 'zod';

import { Field, useZodForm } from '../../../lib/form';
import { ErrorAlert, useLabel } from '../common';

/** Same rules as `CreateRoleRequestSchema` (07 §4.6), with messages as i18n keys. */
const RoleFormSchema = z.object({
  en: z.string().trim().min(1, 'form.required').max(200, 'form.invalid'),
  bn: z.string().trim().max(200, 'form.invalid'),
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,63}$/, 'admin.roles.keyInvalid'),
});

/** `Sales viewer` → `sales_viewer` (the admin may still edit it). */
export function keyFromName(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 64);
  return key.length >= 2 ? key : '';
}

export function RoleFormDialog({
  open,
  onOpenChange,
  cloneOf,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cloneOf?: RoleSummary;
}) {
  const { t } = useI18n();
  const label = useLabel();
  const router = useRouter();
  const create = useCreateRole();
  const clone = useCloneRole();
  const pending = create.isPending || clone.isPending;
  const form = useZodForm(RoleFormSchema, {
    defaultValues: {
      en: cloneOf ? t('admin.roles.copyOf', { role: label(cloneOf.name) }) : '',
      bn: '',
      key: cloneOf ? keyFromName(`${cloneOf.key}_copy`) : '',
    },
  });
  const nameField = form.register('en');

  const submit = form.handleSubmit((v) => {
    const name = { en: v.en, ...(v.bn ? { bn: v.bn } : {}) };
    const done = (id: string | undefined) => {
      toast.success(t('admin.roles.created', { role: name.en }));
      onOpenChange(false);
      if (id) router.push(`/admin/roles/${id}`);
    };
    const onError = (err: unknown) => {
      if (isApiError(err) && err.code === 'DUPLICATE') {
        form.setError('key', { type: 'server', message: t('admin.errors.duplicate') });
        form.setFocus('key');
      }
    };
    if (cloneOf) {
      clone.mutate({ id: cloneOf.id, key: v.key, name }, { onSuccess: (r) => done(r.id), onError });
    } else {
      create.mutate({ key: v.key, name }, { onSuccess: (r) => done(r.id), onError });
    }
  });

  const error = create.error ?? clone.error;
  const shown = error && !(isApiError(error) && error.code === 'DUPLICATE') ? error : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {cloneOf
              ? t('admin.roles.cloneTitle', { role: label(cloneOf.name) })
              : t('admin.roles.newTitle')}
          </DialogTitle>
          <DialogDescription>
            {cloneOf ? t('admin.roles.cloneDescription') : t('admin.roles.newDescription')}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <ErrorAlert error={shown} />
          <Field form={form} name="en" label={t('admin.roles.nameEn')}>
            {(field) => (
              <Input
                {...field}
                onChange={(e) => {
                  void nameField.onChange(e);
                  // The key follows the name until the admin edits the key itself.
                  if (!cloneOf && !form.formState.dirtyFields.key) {
                    form.setValue('key', keyFromName(e.target.value));
                  }
                }}
              />
            )}
          </Field>
          <Field
            form={form}
            name="bn"
            label={t('admin.roles.nameBn')}
            hint={t('admin.roles.nameBnHint')}
          >
            {(field) => <Input {...field} lang="bn" />}
          </Field>
          <Field
            form={form}
            name="key"
            label={t('admin.roles.key')}
            hint={t('admin.roles.keyHint')}
          >
            {(field) => (
              <Input {...field} className="font-mono" autoCapitalize="none" spellCheck={false} />
            )}
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('security.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending
                ? t('admin.saving')
                : cloneOf
                  ? t('admin.roles.clone')
                  : t('admin.roles.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
