'use client';
// Second sign-in step (09 §1, P1-03): the 6-digit code from the authenticator app, or a
// recovery code. Wrong code → inline, the field is cleared and focused. Locked or timed out
// → back to sign-in with the reason. "Cancel" ends the pending session.
import { isApiError, useLogout, useVerifyMfa } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, FormField, InlineAlert, Input } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { safeNext } from '../../lib/safe-next';
import { loginErrorMessage } from './auth-errors';

type Mode = 'app' | 'recovery';

export function MfaChallengeForm() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const verify = useVerifyMfa();
  const logout = useLogout();
  const [mode, setMode] = useState<Mode>('app');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), [mode]);

  const switchMode = () => {
    setMode((m) => (m === 'app' ? 'recovery' : 'app'));
    setValue('');
    setError(null);
  };

  const fail = (message: string) => {
    setError(message);
    setValue('');
    inputRef.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const code = value.replace(/\s/g, '');
    if (mode === 'app' && !/^\d{6}$/.test(code)) return fail(t('auth.mfa.codeRequired'));
    if (mode === 'recovery' && code.length < 10) return fail(t('auth.mfa.recoveryRequired'));
    setError(null);
    verify.mutate(mode === 'app' ? { code } : { recoveryCode: code }, {
      onSuccess: (res) => {
        const target = encodeURIComponent(next);
        router.replace(
          !res.mfaRequired && res.mustChangePassword ? `/change-password?next=${target}` : next,
        );
      },
      onError: (err) => {
        if (!isApiError(err)) return fail(loginErrorMessage(err, t));
        if (err.code === 'VALIDATION_FAILED') {
          return fail(mode === 'app' ? t('auth.mfa.wrongCode') : t('auth.mfa.wrongRecovery'));
        }
        if (err.code === 'ACCOUNT_LOCKED' || err.code === 'SESSION_EXPIRED') {
          // The pending session is over: start again from the password.
          window.location.assign(
            err.code === 'SESSION_EXPIRED'
              ? `/login?expired=1&next=${encodeURIComponent(next)}`
              : `/login?next=${encodeURIComponent(next)}`,
          );
          return;
        }
        if (err.code === 'UNAUTHENTICATED') {
          window.location.assign(`/login?next=${encodeURIComponent(next)}`);
          return;
        }
        fail(loginErrorMessage(err, t));
      },
    });
  };

  const cancel = () =>
    logout.mutate(undefined, { onSettled: () => window.location.assign('/login') });

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-labelledby="mfa-title">
      <div className="flex flex-col gap-1">
        <h1 id="mfa-title" className="text-xl font-semibold">
          {t('auth.mfa.title')}
        </h1>
        <p className="text-sm text-muted-foreground">
          {mode === 'app' ? t('auth.mfa.subtitle') : t('auth.mfa.recoverySubtitle')}
        </p>
      </div>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <FormField
        key={mode}
        label={mode === 'app' ? t('auth.mfa.code') : t('auth.mfa.recoveryCode')}
      >
        {(field) =>
          mode === 'app' ? (
            <Input
              {...field}
              ref={inputRef}
              name="one-time-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={7}
              className="font-mono text-lg tracking-[0.4em]"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/[^\d ]/g, ''))}
            />
          ) : (
            <Input
              {...field}
              ref={inputRef}
              name="recovery-code"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={20}
              className="font-mono"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )
        }
      </FormField>
      <Button type="submit" className="w-full" disabled={verify.isPending}>
        {verify.isPending ? t('auth.mfa.submitting') : t('auth.mfa.submit')}
      </Button>
      <Button type="button" variant="link" onClick={switchMode}>
        {mode === 'app' ? t('auth.mfa.useRecovery') : t('auth.mfa.useApp')}
      </Button>
      <Button type="button" variant="ghost" onClick={cancel} disabled={logout.isPending}>
        {t('auth.mfa.cancel')}
      </Button>
    </form>
  );
}
