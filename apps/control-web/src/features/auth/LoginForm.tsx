'use client';
// Vendor sign-in (04 §7). The password step never signs in by itself: next is the code step,
// or — on the first sign-in — setting up the authenticator app (MFA is mandatory).
import { useI18n } from '@nexus/i18n/react';
import { Button, FormField, InlineAlert, Input, PasswordInput } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { z } from 'zod';

import { useZodForm } from '../../lib/form';
import { safeNext } from '../../lib/safe-next';
import { authErrorMessage } from './auth-errors';
import { useVendorLogin } from './hooks';

const LoginSchema = z.object({
  email: z.string().trim().min(1, 'cp.login.required'),
  password: z.string().min(1, 'cp.login.required'),
});

export function LoginForm() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const login = useVendorLogin();
  const form = useZodForm(LoginSchema, { defaultValues: { email: '', password: '' } });
  const { errors } = form.formState;

  useEffect(() => form.setFocus('email'), [form]);

  const submit = form.handleSubmit((values) => {
    login.mutate(values, {
      onSuccess: (res) => {
        const target = encodeURIComponent(next);
        router.replace(
          res.stage === 'enroll' ? `/enroll?next=${target}` : `/login/mfa?next=${target}`,
        );
      },
      onError: () => {
        form.resetField('password');
        form.setFocus('password');
      },
    });
  });

  const missing = errors.email ?? errors.password;
  const error = missing ? missing.message : login.error ? authErrorMessage(login.error, t) : null;
  const notice =
    params.get('expired') === '1'
      ? t('auth.login.expired')
      : params.get('signedOut') === '1'
        ? t('auth.login.signedOut')
        : null;

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-labelledby="login-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="login-title" className="text-xl font-semibold">
          {t('auth.login.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('cp.login.subtitle')}</p>
      </div>
      {notice && !error ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <FormField label={t('cp.login.email')}>
        {(field) => (
          <Input
            {...field}
            {...form.register('email')}
            type="email"
            aria-invalid={errors.email ? true : undefined}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}
      </FormField>
      <FormField label={t('auth.login.password')}>
        {(field) => (
          <PasswordInput
            {...field}
            {...form.register('password')}
            aria-invalid={errors.password ? true : undefined}
            autoComplete="current-password"
            showLabel={t('auth.login.showPassword')}
            hideLabel={t('auth.login.hidePassword')}
          />
        )}
      </FormField>
      <Button type="submit" className="w-full" disabled={login.isPending}>
        {login.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{t('cp.login.help')}</p>
    </form>
  );
}
