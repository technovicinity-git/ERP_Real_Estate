'use client';
// Password change: forced after the first sign-in (temporary password), also reachable from the
// security page. Other sessions end; this one continues with new tokens.
import { isApiError } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, PasswordInput, toast } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { z } from 'zod';

import { Field, setServerErrors, useZodForm } from '../../lib/form';
import { safeNext } from '../../lib/safe-next';
import { authErrorMessage } from './auth-errors';
import { useChangeVendorPassword, useVendorLogout, useVendorMe } from './hooks';

/** Mirrors @nexus/core-auth PASSWORD_MIN_LENGTH for instant feedback; the server re-checks. */
const PASSWORD_MIN = 10;

const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'auth.password.currentIncorrect'),
    newPassword: z.string().refine((v) => [...v].length >= PASSWORD_MIN, 'auth.password.tooShort'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'auth.password.sameAsCurrent',
  })
  .refine((v) => v.confirm === v.newPassword, {
    path: ['confirm'],
    message: 'auth.password.mismatch',
  });

export function ChangePasswordForm() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const me = useVendorMe();
  const change = useChangeVendorPassword();
  const logout = useVendorLogout();
  const form = useZodForm(ChangePasswordSchema, {
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });

  useEffect(() => form.setFocus('currentPassword'), [form]);

  const submit = form.handleSubmit(({ currentPassword, newPassword }) => {
    change.mutate(
      { currentPassword, newPassword },
      {
        onSuccess: () => {
          toast.success(t('auth.password.changed'));
          router.replace(next);
        },
        onError: (error) => {
          setServerErrors(
            form,
            error,
            {
              currentPassword: 'auth.password.currentIncorrect',
              'newPassword:reused': 'auth.password.sameAsCurrent',
              newPassword: 'auth.password.tooShort',
            },
            t,
          );
        },
      },
    );
  });

  const generalError =
    change.error && !(isApiError(change.error) && change.error.code === 'VALIDATION_FAILED')
      ? authErrorMessage(change.error, t)
      : null;
  const passwordProps = {
    showLabel: t('auth.login.showPassword'),
    hideLabel: t('auth.login.hidePassword'),
  };

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-labelledby="password-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="password-title" className="text-xl font-semibold">
          {t('auth.password.title')}
        </h1>
        {me.data?.user.mustChangePassword ? (
          <p className="text-sm text-muted-foreground">{t('auth.password.required')}</p>
        ) : null}
      </div>
      {generalError ? <InlineAlert tone="danger">{generalError}</InlineAlert> : null}
      <input
        type="hidden"
        name="username"
        autoComplete="username"
        value={me.data?.user.email ?? ''}
      />
      <Field form={form} name="currentPassword" label={t('auth.password.current')}>
        {(field) => <PasswordInput {...field} {...passwordProps} autoComplete="current-password" />}
      </Field>
      <Field
        form={form}
        name="newPassword"
        label={t('auth.password.new')}
        hint={t('auth.password.hint')}
      >
        {(field) => <PasswordInput {...field} {...passwordProps} autoComplete="new-password" />}
      </Field>
      <Field form={form} name="confirm" label={t('auth.password.confirm')}>
        {(field) => <PasswordInput {...field} {...passwordProps} autoComplete="new-password" />}
      </Field>
      <Button type="submit" className="w-full" disabled={change.isPending}>
        {change.isPending ? t('auth.password.submitting') : t('auth.password.submit')}
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={() =>
          logout.mutate(undefined, {
            onSettled: () => window.location.assign('/login?signedOut=1'),
          })
        }
        disabled={logout.isPending}
      >
        {t('auth.password.cancel')}
      </Button>
    </form>
  );
}
