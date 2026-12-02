'use client';
// Password reset by e-mail code (09 §1, P1-03). Step 1: the e-mail address → a neutral
// "if an account uses it, we sent a code" (accounts are never revealed). Step 2: the code
// and the new password. Success → sign-in with a notice; every device was signed out.
import { isApiError, useForgotPassword, useResetPassword } from '@nexus/api-client';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Button, FormField, InlineAlert, Input, PasswordInput } from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { loginErrorMessage } from './auth-errors';
import { PASSWORD_MIN } from './password-policy';

/** Seconds before another code can be requested (the server also limits: 3 per hour). */
const RESEND_AFTER_SECONDS = 60;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Field = 'code' | 'newPassword' | 'confirm';

export function ForgotPasswordForm() {
  const { t, locale } = useI18n();
  const forgot = useForgotPassword();
  const reset = useResetPassword();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [values, setValues] = useState({ code: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => (step === 'email' ? emailRef : codeRef).current?.focus(), [step]);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const requestCode = (onSent: () => void) => {
    setGeneral(null);
    forgot.mutate(
      { email: email.trim().toLowerCase() },
      {
        onSuccess: () => {
          setWait(RESEND_AFTER_SECONDS);
          onSent();
        },
        onError: (err) =>
          setGeneral(
            isApiError(err) && err.code === 'RATE_LIMITED'
              ? t('auth.forgot.rateLimited')
              : loginErrorMessage(err, t),
          ),
      },
    );
  };

  const submitEmail = (event: FormEvent) => {
    event.preventDefault();
    if (!EMAIL.test(email.trim())) {
      setEmailError(t('auth.forgot.emailInvalid'));
      emailRef.current?.focus();
      return;
    }
    setEmailError(null);
    requestCode(() => setStep('code'));
  };

  const set = (field: Field) => (e: { target: { value: string } }) =>
    setValues((v) => ({
      ...v,
      [field]: field === 'code' ? e.target.value.replace(/[^\d ]/g, '') : e.target.value,
    }));

  const showErrors = (found: Partial<Record<Field, string>>) => {
    setErrors(found);
    const refs = { code: codeRef, newPassword: newRef, confirm: confirmRef };
    const first = (['code', 'newPassword', 'confirm'] as const).find((f) => found[f]);
    if (first) refs[first].current?.focus();
  };

  const submitReset = (event: FormEvent) => {
    event.preventDefault();
    const code = values.code.replace(/\s/g, '');
    const found: Partial<Record<Field, string>> = {};
    if (!/^\d{6}$/.test(code)) found.code = t('auth.mfa.codeRequired');
    if ([...values.newPassword].length < PASSWORD_MIN)
      found.newPassword = t('auth.password.tooShort');
    if (values.confirm !== values.newPassword) found.confirm = t('auth.password.mismatch');
    if (Object.keys(found).length) return showErrors(found);
    setErrors({});
    setGeneral(null);
    reset.mutate(
      { email: email.trim().toLowerCase(), code, newPassword: values.newPassword },
      {
        onSuccess: () => window.location.assign('/login?reset=1'),
        onError: (err) => {
          if (isApiError(err) && err.code === 'VALIDATION_FAILED') {
            const server: Partial<Record<Field, string>> = {};
            for (const d of err.details ?? []) {
              if (d.path === 'code') server.code = t('auth.forgot.codeInvalid');
              if (d.path === 'newPassword') server.newPassword = t('auth.password.tooShort');
            }
            if (server.code) setValues((v) => ({ ...v, code: '' }));
            return showErrors(server);
          }
          setGeneral(
            isApiError(err) && err.code === 'RATE_LIMITED'
              ? t('auth.forgot.rateLimited')
              : loginErrorMessage(err, t),
          );
        },
      },
    );
  };

  const otherEmail = () => {
    setStep('email');
    setValues({ code: '', newPassword: '', confirm: '' });
    setErrors({});
    setGeneral(null);
  };

  const passwordProps = {
    showLabel: t('auth.login.showPassword'),
    hideLabel: t('auth.login.hidePassword'),
  };
  const back = (
    <Button asChild variant="link" className="self-center">
      <Link href="/login">{t('auth.forgot.back')}</Link>
    </Button>
  );

  if (step === 'email') {
    return (
      <form
        noValidate
        onSubmit={submitEmail}
        className="flex flex-col gap-4"
        aria-labelledby="forgot-title"
      >
        <div className="flex flex-col gap-1">
          <h1 id="forgot-title" className="text-xl font-semibold">
            {t('auth.forgot.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('auth.forgot.subtitle')}</p>
        </div>
        {general ? <InlineAlert tone="danger">{general}</InlineAlert> : null}
        <FormField label={t('auth.forgot.email')} error={emailError ?? undefined}>
          {(field) => (
            <Input
              {...field}
              ref={emailRef}
              type="email"
              name="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </FormField>
        <Button type="submit" className="w-full" disabled={forgot.isPending}>
          {forgot.isPending ? t('auth.forgot.sending') : t('auth.forgot.send')}
        </Button>
        <p className="text-xs text-muted-foreground">{t('auth.forgot.noEmail')}</p>
        {back}
      </form>
    );
  }

  return (
    <form
      noValidate
      onSubmit={submitReset}
      className="flex flex-col gap-4"
      aria-labelledby="forgot-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="forgot-title" className="text-xl font-semibold">
          {t('auth.forgot.title')}
        </h1>
      </div>
      <InlineAlert tone="info">{t('auth.forgot.sent', { email: email.trim() })}</InlineAlert>
      {general ? <InlineAlert tone="danger">{general}</InlineAlert> : null}
      {/* Lets password managers save the new password for the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email.trim()} />
      <FormField label={t('auth.forgot.code')} error={errors.code}>
        {(field) => (
          <Input
            {...field}
            ref={codeRef}
            name="one-time-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            className="font-mono text-lg tracking-[0.4em]"
            value={values.code}
            onChange={set('code')}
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
      <Button type="submit" className="w-full" disabled={reset.isPending}>
        {reset.isPending ? t('auth.forgot.submitting') : t('auth.forgot.submit')}
      </Button>
      <div className="flex flex-col items-center gap-1">
        <Button
          type="button"
          variant="link"
          disabled={wait > 0 || forgot.isPending}
          onClick={() => requestCode(() => codeRef.current?.focus())}
        >
          {t('auth.forgot.resend')}
        </Button>
        {wait > 0 ? (
          <p className="text-xs text-muted-foreground" aria-live="off">
            {t('auth.forgot.resendIn', { seconds: formatNumber(wait, { locale }) })}
          </p>
        ) : null}
        <Button type="button" variant="link" onClick={otherEmail}>
          {t('auth.forgot.otherEmail')}
        </Button>
      </div>
      {back}
    </form>
  );
}
