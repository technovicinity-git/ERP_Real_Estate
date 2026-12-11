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
import { useId } from 'react';
import { Controller } from 'react-hook-form';
import { z } from 'zod';

import { Field, fieldError, setServerErrors, useZodForm } from '../../../lib/form';
import { NewPasswordSchema } from '../../auth/ChangePasswordForm';
import { useCurrentCompany } from '../../shell/use-shell-data';
import { ErrorAlert } from '../common';

/** Same rules as `CreateUserRequestSchema` (07 §4.6), with messages as i18n keys. */
const NewUserSchema = z
  .object({
    fullName: z.string().trim().min(1, 'form.required').max(200, 'form.invalid'),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{3,64}$/, 'admin.users.usernameInvalid'),
    email: z.union([
      z.literal(''),
      z.string().trim().toLowerCase().pipe(z.email('auth.forgot.emailInvalid')),
    ]),
    phone: z.string().trim().max(32, 'form.invalid'),
    password: NewPasswordSchema,
    companyIds: z.array(z.uuid()).min(1, 'admin.users.companiesRequired'),
    defaultCompanyId: z.string(),
  })
  .refine((v) => v.companyIds.includes(v.defaultCompanyId), {
    path: ['defaultCompanyId'],
    message: 'admin.users.companiesRequired',
  });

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
  const companiesId = useId();
  const defaultLabel = useId();
  const form = useZodForm(NewUserSchema, {
    defaultValues: {
      fullName: '',
      username: '',
      email: '',
      phone: '',
      password: '',
      companyIds: company ? [company.id] : [],
      defaultCompanyId: company?.id ?? '',
    },
  });
  const chosen = form.watch('companyIds');

  const submit = form.handleSubmit((v) => {
    create.mutate(
      {
        username: v.username,
        fullName: v.fullName,
        ...(v.email ? { email: v.email } : {}),
        ...(v.phone ? { phone: v.phone } : {}),
        password: v.password,
        companyIds: v.companyIds,
        defaultCompanyId: v.defaultCompanyId,
        locale: 'en',
      },
      {
        onSuccess: (res) => {
          toast.success(t('admin.users.created', { name: v.fullName }));
          onDone();
          if (res.id) router.push(`/admin/users/${res.id}`);
        },
        onError: (err) => {
          if (isApiError(err) && err.code === 'DUPLICATE') {
            form.setError('username', { type: 'server', message: t('admin.errors.duplicate') });
            form.setFocus('username');
            return;
          }
          setServerErrors(
            form,
            err,
            { password: 'auth.password.tooShort', username: 'admin.users.usernameInvalid' },
            t,
          );
        },
      },
    );
  });

  const general =
    create.error &&
    !(isApiError(create.error) && ['DUPLICATE', 'VALIDATION_FAILED'].includes(create.error.code))
      ? create.error
      : null;
  const companiesError = fieldError(form, 'companyIds') ?? fieldError(form, 'defaultCompanyId');

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <ErrorAlert error={general} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field form={form} name="fullName" label={t('admin.users.col.name')}>
          {(field) => <Input {...field} autoComplete="off" />}
        </Field>
        <Field
          form={form}
          name="username"
          label={t('admin.users.col.username')}
          hint={t('admin.users.usernameHint')}
        >
          {(field) => (
            <Input {...field} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          )}
        </Field>
        <Field form={form} name="email" label={t('admin.users.col.email')}>
          {(field) => <Input {...field} type="email" autoComplete="off" />}
        </Field>
        <Field form={form} name="phone" label={t('admin.users.col.phone')}>
          {(field) => <Input {...field} type="tel" autoComplete="off" />}
        </Field>
      </div>
      <Field
        form={form}
        name="password"
        label={t('admin.users.tempPassword')}
        hint={t('admin.users.tempPasswordHint')}
      >
        {(field) => (
          <PasswordInput
            {...field}
            autoComplete="new-password"
            showLabel={t('auth.login.showPassword')}
            hideLabel={t('auth.login.hidePassword')}
          />
        )}
      </Field>
      <Controller
        control={form.control}
        name="companyIds"
        render={({ field }) => (
          <fieldset
            className="flex flex-col gap-2"
            aria-describedby={companiesError ? `${companiesId}-error` : undefined}
          >
            <legend className="text-sm font-medium">{t('admin.users.companies')}</legend>
            {companies.data?.items.map((c, i) => {
              const id = `${companiesId}-${c.id}`;
              const value = field.value ?? [];
              return (
                <div key={c.id} className="flex min-h-6 items-center gap-3">
                  <Checkbox
                    id={id}
                    ref={i === 0 ? field.ref : undefined}
                    checked={value.includes(c.id)}
                    aria-invalid={companiesError ? true : undefined}
                    onCheckedChange={(on) => {
                      const next = on ? [...value, c.id] : value.filter((x) => x !== c.id);
                      field.onChange(next);
                      if (!next.includes(form.getValues('defaultCompanyId'))) {
                        form.setValue('defaultCompanyId', next[0] ?? '');
                      }
                    }}
                    onBlur={field.onBlur}
                  />
                  <label htmlFor={id} className="text-sm">
                    {c.name}
                  </label>
                </div>
              );
            })}
            {companiesError ? (
              <p id={`${companiesId}-error`} className="text-xs font-medium text-danger">
                {companiesError}
              </p>
            ) : null}
          </fieldset>
        )}
      />
      {chosen.length > 1 ? (
        <Controller
          control={form.control}
          name="defaultCompanyId"
          render={({ field }) => (
            <div className="flex flex-col gap-1.5">
              <span id={defaultLabel} className="text-sm font-medium">
                {t('admin.users.defaultCompany')}
              </span>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger ref={field.ref} aria-labelledby={defaultLabel}>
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
          )}
        />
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
