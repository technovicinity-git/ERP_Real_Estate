'use client';
// Password change (09 §1): forced after signing in with a temporary password, also reachable
// from the account menu. Other devices are signed out by the server; this one continues.
import { isApiError, useChangePassword, useLogout, useMe } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, FormField, InlineAlert, PasswordInput, toast } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { safeNext } from '../../lib/safe-next';
import { loginErrorMessage } from './auth-errors';
import { PASSWORD_MIN } from './password-policy';

type Field = 'currentPassword' | 'newPassword' | 'confirm';

export function ChangePasswordForm() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const me = useMe();
  const change = useChangePassword();
  const logout = useLogout();
  const [values, setValues] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => currentRef.current?.focus(), []);

  /** Focus the first field with an error (only called from event handlers). */
  const focusField = (field: Field) =>
    ({ currentPassword: currentRef, newPassword: newRef, confirm: confirmRef })[
      field
    ].current?.focus();

  const set = (field: Field) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  const showErrors = (found: Partial<Record<Field, string>>) => {
    setErrors(found);
    const first = (['currentPassword', 'newPassword', 'confirm'] as const).find((f) => found[f]);
    if (first) focusField(first);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Partial<Record<Field, string>> = {};
    if (!values.currentPassword) found.currentPassword = t('auth.password.currentIncorrect');
    if ([...values.newPassword].length < PASSWORD_MIN)
      found.newPassword = t('auth.password.tooShort');
    else if (values.newPassword === values.currentPassword)
      found.newPassword = t('auth.password.sameAsCurrent');
    if (values.confirm !== values.newPassword) found.confirm = t('auth.password.mismatch');
    if (Object.keys(found).length) return showErrors(found);
    setErrors({});
    change.mutate(
      { currentPassword: values.currentPassword, newPassword: values.newPassword },
      {
        onSuccess: () => {
          toast.success(t('auth.password.changed'));
          router.replace(next);
        },
        onError: (error) => {
          if (isApiError(error) && error.code === 'VALIDATION_FAILED') {
            const server: Partial<Record<Field, string>> = {};
            for (const d of error.details ?? []) {
              if (d.path === 'currentPassword')
                server.currentPassword = t('auth.password.currentIncorrect');
              if (d.path === 'newPassword') {
                server.newPassword =
                  d.code === 'same_as_current'
                    ? t('auth.password.sameAsCurrent')
                    : t('auth.password.tooShort');
              }
            }
            showErrors(server);
          }
        },
      },
    );
  };

  const signOut = () =>
    logout.mutate(undefined, { onSettled: () => window.location.assign('/login?signedOut=1') });

  const generalError =
    change.error && !(isApiError(change.error) && change.error.code === 'VALIDATION_FAILED')
      ? loginErrorMessage(change.error, t)
      : null;
  const passwordProps = {
    showLabel: t('auth.login.showPassword'),
    hideLabel: t('auth.login.hidePassword'),
  };

  return (
    <form
      noValidate
      onSubmit={submit}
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
      {/* Lets password managers save the new password for the right account. */}
      <input
        type="hidden"
        name="username"
        autoComplete="username"
        value={me.data?.user.username ?? ''}
      />
      <FormField label={t('auth.password.current')} error={errors.currentPassword}>
        {(field) => (
          <PasswordInput
            {...field}
            {...passwordProps}
            ref={currentRef}
            name="current-password"
            autoComplete="current-password"
            value={values.currentPassword}
            onChange={set('currentPassword')}
          />
        )}
      </FormField>
      <FormField
        label={t('auth.password.new')}
        hint={t('auth.password.hint')}
        error={errors.newPassword}
      >
        {(field) => (
          <PasswordInput
            {...field}
            {...passwordProps}
            ref={newRef}
            name="new-password"
            autoComplete="new-password"
            value={values.newPassword}
            onChange={set('newPassword')}
          />
        )}
      </FormField>
      <FormField label={t('auth.password.confirm')} error={errors.confirm}>
        {(field) => (
          <PasswordInput
            {...field}
            {...passwordProps}
            ref={confirmRef}
            name="confirm-password"
            autoComplete="new-password"
            value={values.confirm}
            onChange={set('confirm')}
          />
        )}
      </FormField>
      <Button type="submit" className="w-full" disabled={change.isPending}>
        {change.isPending ? t('auth.password.submitting') : t('auth.password.submit')}
      </Button>
      <Button type="button" variant="ghost" onClick={signOut} disabled={logout.isPending}>
        {t('auth.password.cancel')}
      </Button>
    </form>
  );
}
