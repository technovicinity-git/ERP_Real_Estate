'use client';
// New user (wireframe §2.2): the admin sets a temporary password and passes it on; the user
// must change it at first sign-in (09 §1). Companies decide where the user can work.
import { isApiError, useAdminCompanies, useCreateUser } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  PasswordInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';

import { PASSWORD_MIN } from '../../auth/password-policy';
import { useCurrentCompany } from '../../shell/use-shell-data';
import { ErrorAlert } from '../common';

type Field = 'username' | 'fullName' | 'email' | 'password' | 'companies';
const USERNAME = /^[a-z0-9._-]{3,64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function CreateUserDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('admin.users.newTitle')}</DialogTitle>
          <DialogDescription>{t('admin.users.newDescription')}</DialogDescription>
        </DialogHeader>
        <CreateUserForm onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CreateUserForm({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const companies = useAdminCompanies();
  const { company } = useCurrentCompany();
  const create = useCreateUser();
  const [v, setV] = useState({ username: '', fullName: '', email: '', phone: '', password: '' });
  const [chosen, setChosen] = useState<string[]>(company ? [company.id] : []);
  const [defaultCompany, setDefaultCompany] = useState<string | null>(company?.id ?? null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const companiesLabel = useId();
  const defaultLabel = useId();

  const set = (field: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((s) => ({ ...s, [field]: e.target.value }));

  const toggleCompany = (id: string, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter((c) => c !== id);
    setChosen(next);
    if (!next.includes(defaultCompany ?? '')) setDefaultCompany(next[0] ?? null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Partial<Record<Field, string>> = {};
    const username = v.username.trim().toLowerCase();
    if (!USERNAME.test(username)) found.username = t('admin.users.usernameInvalid');
    if (!v.fullName.trim()) found.fullName = t('admin.users.required');
    if (v.email.trim() && !EMAIL.test(v.email.trim())) found.email = t('auth.forgot.emailInvalid');
    if ([...v.password].length < PASSWORD_MIN) found.password = t('auth.password.tooShort');
    if (!chosen.length || !defaultCompany) found.companies = t('admin.users.companiesRequired');
    setErrors(found);
    if (Object.keys(found).length) {
      const first = (['username', 'fullName', 'email', 'password'] as const).find((f) => found[f]);
      if (first) document.getElementById(`new-user-${first}`)?.focus();
      return;
    }
    create.mutate(
      {
        username,
        fullName: v.fullName.trim(),
        ...(v.email.trim() ? { email: v.email.trim().toLowerCase() } : {}),
        ...(v.phone.trim() ? { phone: v.phone.trim() } : {}),
        password: v.password,
        companyIds: chosen,
        defaultCompanyId: defaultCompany!,
        locale: 'en',
      },
      {
        onSuccess: (res) => {
          toast.success(t('admin.users.created', { name: v.fullName.trim() }));
          onDone();
          if (res.id) router.push(`/admin/users/${res.id}`);
        },
        onError: (err) => {
          if (isApiError(err) && err.code === 'DUPLICATE') {
            setErrors({ username: t('admin.errors.duplicate') });
          } else if (isApiError(err) && err.code === 'VALIDATION_FAILED') {
            const server: Partial<Record<Field, string>> = {};
            for (const d of err.details ?? []) {
              if (d.path === 'password') server.password = t('auth.password.tooShort');
              if (d.path === 'username') server.username = t('admin.users.usernameInvalid');
            }
            setErrors(server);
          }
        },
      },
    );
  };

  const general =
    create.error &&
    !(isApiError(create.error) && ['DUPLICATE', 'VALIDATION_FAILED'].includes(create.error.code))
      ? create.error
      : null;

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <ErrorAlert error={general} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="new-user-fullName" label={t('admin.users.col.name')} error={errors.fullName}>
          {(field) => (
            <Input {...field} autoComplete="off" value={v.fullName} onChange={set('fullName')} />
          )}
        </FormField>
        <FormField
          id="new-user-username"
          label={t('admin.users.col.username')}
          hint={t('admin.users.usernameHint')}
          error={errors.username}
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={v.username}
              onChange={set('username')}
            />
          )}
        </FormField>
        <FormField id="new-user-email" label={t('admin.users.col.email')} error={errors.email}>
          {(field) => (
            <Input
              {...field}
              type="email"
              autoComplete="off"
              value={v.email}
              onChange={set('email')}
            />
          )}
        </FormField>
        <FormField id="new-user-phone" label={t('admin.users.col.phone')}>
          {(field) => (
            <Input
              {...field}
              type="tel"
              autoComplete="off"
              value={v.phone}
              onChange={set('phone')}
            />
          )}
        </FormField>
      </div>
      <FormField
        id="new-user-password"
        label={t('admin.users.tempPassword')}
        hint={t('admin.users.tempPasswordHint')}
        error={errors.password}
      >
        {(field) => (
          <PasswordInput
            {...field}
            autoComplete="new-password"
            showLabel={t('auth.login.showPassword')}
            hideLabel={t('auth.login.hidePassword')}
            value={v.password}
            onChange={set('password')}
          />
        )}
      </FormField>
      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={errors.companies ? `${companiesLabel}-error` : undefined}
      >
        <legend id={companiesLabel} className="text-sm font-medium">
          {t('admin.users.companies')}
        </legend>
        {companies.data?.items.map((c) => {
          const id = `new-user-company-${c.id}`;
          return (
            <div key={c.id} className="flex min-h-6 items-center gap-3">
              <Checkbox
                id={id}
                checked={chosen.includes(c.id)}
                onCheckedChange={(on) => toggleCompany(c.id, on === true)}
              />
              <label htmlFor={id} className="text-sm">
                {c.name}
              </label>
            </div>
          );
        })}
        {errors.companies ? (
          <p id={`${companiesLabel}-error`} className="text-xs font-medium text-danger">
            {errors.companies}
          </p>
        ) : null}
      </fieldset>
      {chosen.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <span id={defaultLabel} className="text-sm font-medium">
            {t('admin.users.defaultCompany')}
          </span>
          <Select value={defaultCompany ?? ''} onValueChange={setDefaultCompany}>
            <SelectTrigger aria-labelledby={defaultLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {companies.data?.items
                .filter((c) => chosen.includes(c.id))
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? t('admin.saving') : t('admin.users.create')}
        </Button>
      </DialogFooter>
    </form>
  );
}
