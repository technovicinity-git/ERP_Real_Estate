'use client';
// Password reset by e-mail code (09 §1, P1-03). Step 1: the e-mail address → a neutral
// "if an account uses it, we sent a code" (accounts are never revealed). Step 2: the code
// and the new password. Success → sign-in with a notice; every device was signed out.
import { isApiError, useForgotPassword, useResetPassword } from '@nexus/api-client';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, Input, PasswordInput } from '@nexus/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { z } from 'zod';

import { Field, setServerErrors, useZodForm } from '../../lib/form';
import { loginErrorMessage } from './auth-errors';
import { NewPasswordSchema } from './ChangePasswordForm';
import { CodeSchema } from './MfaChallengeForm';

/** Seconds before another code can be requested (the server also limits: 3 per hour). */
const RESEND_AFTER_SECONDS = 60;

const EmailSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('auth.forgot.emailInvalid')),
});

const ResetSchema = z
  .object({ code: CodeSchema, newPassword: NewPasswordSchema, confirm: z.string() })
  .refine((v) => v.confirm === v.newPassword, {
    path: ['confirm'],
    message: 'auth.password.mismatch',
  });

export function ForgotPasswordForm() {
  const [email, setEmail] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  return email === null ? (
    <EmailStep
      onSent={(address) => {
        setEmail(address);
        setWait(RESEND_AFTER_SECONDS);
      }}
    />
  ) : (
    <ResetStep
      email={email}
      wait={wait}
      onResent={() => setWait(RESEND_AFTER_SECONDS)}
      onOtherEmail={() => setEmail(null)}
    />
  );
}

function useForgotErrorText() {
  const { t } = useI18n();
  return (err: unknown) =>
    isApiError(err) && err.code === 'RATE_LIMITED'
      ? t('auth.forgot.rateLimited')
      : loginErrorMessage(err, t);
}

function BackToSignIn() {
  const { t } = useI18n();
  return (
    <Button asChild variant="link" className="self-center">
      <Link href="/login">{t('auth.forgot.back')}</Link>
    </Button>
  );
}

function EmailStep({ onSent }: { onSent: (email: string) => void }) {
  const { t } = useI18n();
  const forgot = useForgotPassword();
  const errorText = useForgotErrorText();
  const form = useZodForm(EmailSchema, { defaultValues: { email: '' } });

  useEffect(() => form.setFocus('email'), [form]);

  const submit = form.handleSubmit(({ email }) => {
    forgot.mutate({ email }, { onSuccess: () => onSent(email) });
  });

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-labelledby="forgot-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="forgot-title" className="text-xl font-semibold">
          {t('auth.forgot.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('auth.forgot.subtitle')}</p>
      </div>
      {forgot.error ? <InlineAlert tone="danger">{errorText(forgot.error)}</InlineAlert> : null}
      <Field form={form} name="email" label={t('auth.forgot.email')}>
        {(field) => (
          <Input
            {...field}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}
      </Field>
      <Button type="submit" className="w-full" disabled={forgot.isPending}>
        {forgot.isPending ? t('auth.forgot.sending') : t('auth.forgot.send')}
      </Button>
      <p className="text-xs text-muted-foreground">{t('auth.forgot.noEmail')}</p>
      <BackToSignIn />
    </form>
  );
}

function ResetStep({
  email,
  wait,
  onResent,
  onOtherEmail,
}: {
  email: string;
  wait: number;
  onResent: () => void;
  onOtherEmail: () => void;
}) {
  const { t, locale } = useI18n();
  const forgot = useForgotPassword();
  const reset = useResetPassword();
  const errorText = useForgotErrorText();
  const form = useZodForm(ResetSchema, {
    defaultValues: { code: '', newPassword: '', confirm: '' },
  });

  useEffect(() => form.setFocus('code'), [form]);

  const submit = form.handleSubmit(({ code, newPassword }) => {
    reset.mutate(
      { email, code, newPassword },
      {
        onSuccess: () => window.location.assign('/login?reset=1'),
        onError: (err) => {
          const onField = setServerErrors(
            form,
            err,
            { code: 'auth.forgot.codeInvalid', newPassword: 'auth.password.tooShort' },
            t,
          );
          if (onField && isApiError(err) && err.details?.some((d) => d.path === 'code')) {
            form.setValue('code', '');
          }
        },
      },
    );
  });

  const resend = () =>
    forgot.mutate(
      { email },
      {
        onSuccess: () => {
          onResent();
          form.setFocus('code');
        },
      },
    );

  const general =
    reset.error && !(isApiError(reset.error) && reset.error.code === 'VALIDATION_FAILED')
      ? reset.error
      : (forgot.error ?? null);
  const passwordProps = {
    showLabel: t('auth.login.showPassword'),
    hideLabel: t('auth.login.hidePassword'),
  };

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-labelledby="forgot-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="forgot-title" className="text-xl font-semibold">
          {t('auth.forgot.title')}
        </h1>
      </div>
      <InlineAlert tone="info">{t('auth.forgot.sent', { email })}</InlineAlert>
      {general ? <InlineAlert tone="danger">{errorText(general)}</InlineAlert> : null}
      {/* Lets password managers save the new password for the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <Field form={form} name="code" label={t('auth.forgot.code')}>
        {(field) => (
          <Input
            {...field}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            className="font-mono text-lg tracking-[0.4em]"
          />
        )}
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
      <Button type="submit" className="w-full" disabled={reset.isPending}>
        {reset.isPending ? t('auth.forgot.submitting') : t('auth.forgot.submit')}
      </Button>
      <div className="flex flex-col items-center gap-1">
        <Button
          type="button"
          variant="link"
          disabled={wait > 0 || forgot.isPending}
          onClick={resend}
        >
          {t('auth.forgot.resend')}
        </Button>
        {wait > 0 ? (
          <p className="text-xs text-muted-foreground" aria-live="off">
            {t('auth.forgot.resendIn', { seconds: formatNumber(wait, { locale }) })}
          </p>
        ) : null}
        <Button type="button" variant="link" onClick={onOtherEmail}>
          {t('auth.forgot.otherEmail')}
        </Button>
      </div>
      <BackToSignIn />
    </form>
  );
}
