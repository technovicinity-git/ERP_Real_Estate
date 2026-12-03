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
  FormField,
  Input,
  toast,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

import { ErrorAlert, useLabel } from '../common';

const KEY = /^[a-z][a-z0-9_]{1,63}$/;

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
  const [en, setEn] = useState(
    cloneOf ? t('admin.roles.copyOf', { role: label(cloneOf.name) }) : '',
  );
  const [bn, setBn] = useState('');
  const [key, setKey] = useState(cloneOf ? keyFromName(`${cloneOf.key}_copy`) : '');
  const [keyTouched, setKeyTouched] = useState(Boolean(cloneOf));
  const [errors, setErrors] = useState<{ en?: string; key?: string }>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!en.trim()) found.en = t('admin.users.required');
    if (!KEY.test(key)) found.key = t('admin.roles.keyInvalid');
    setErrors(found);
    if (Object.keys(found).length) return;
    const name = { en: en.trim(), ...(bn.trim() ? { bn: bn.trim() } : {}) };
    const done = (id: string | undefined) => {
      toast.success(t('admin.roles.created', { role: name.en }));
      onOpenChange(false);
      if (id) router.push(`/admin/roles/${id}`);
    };
    const onError = (err: unknown) => {
      if (isApiError(err) && err.code === 'DUPLICATE')
        setErrors({ key: t('admin.errors.duplicate') });
    };
    if (cloneOf) {
      clone.mutate({ id: cloneOf.id, key, name }, { onSuccess: (r) => done(r.id), onError });
    } else {
      create.mutate({ key, name }, { onSuccess: (r) => done(r.id), onError });
    }
  };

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
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <ErrorAlert error={shown} />
          <FormField label={t('admin.roles.nameEn')} {...(errors.en ? { error: errors.en } : {})}>
            {(field) => (
              <Input
                {...field}
                value={en}
                onChange={(e) => {
                  setEn(e.target.value);
                  if (!keyTouched) setKey(keyFromName(e.target.value));
                }}
              />
            )}
          </FormField>
          <FormField label={t('admin.roles.nameBn')} hint={t('admin.roles.nameBnHint')}>
            {(field) => (
              <Input {...field} lang="bn" value={bn} onChange={(e) => setBn(e.target.value)} />
            )}
          </FormField>
          <FormField
            label={t('admin.roles.key')}
            hint={t('admin.roles.keyHint')}
            {...(errors.key ? { error: errors.key } : {})}
          >
            {(field) => (
              <Input
                {...field}
                className="font-mono"
                autoCapitalize="none"
                spellCheck={false}
                value={key}
                onChange={(e) => {
                  setKeyTouched(true);
                  setKey(e.target.value);
                }}
              />
            )}
          </FormField>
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
