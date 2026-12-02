'use client';
// Sign-in form (07 §4.1, 09 §1). Errors appear inline (never only a toast, 14 §6); after a
// failure the password is cleared and focused. Success → the forced password change, or
// back to where the user was going (`next`, same-site paths only). With MFA on, the code
// step comes first (/login/mfa, P1-03).
import { useLogin } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { useStoreApis } from '@nexus/stores';
import { Button, FormField, InlineAlert, Input, PasswordInput } from '@nexus/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { safeNext } from '../../lib/safe-next';
import { loginErrorMessage } from './auth-errors';

export function LoginForm() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { session } = useStoreApis();
  const next = safeNext(params.get('next'));
  const login = useLogin();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [missing, setMissing] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => usernameRef.current?.focus(), []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setMissing(true);
      (username.trim() ? passwordRef : usernameRef).current?.focus();
      return;
    }
    setMissing(false);
    login.mutate(
      { username: username.trim(), password },
      {
        onSuccess: (res) => {
          // A new user starts in their own default company, not the previous user's.
          session.getState().reset();
          const target = encodeURIComponent(next);
          if (res.mfaRequired) router.replace(`/login/mfa?next=${target}`);
          else router.replace(res.mustChangePassword ? `/change-password?next=${target}` : next);
        },
        onError: () => {
          setPassword('');
          passwordRef.current?.focus();
        },
      },
    );
  };

  const error = missing
    ? t('auth.login.required')
    : login.error
      ? loginErrorMessage(login.error, t)
      : null;
  const notice =
    params.get('expired') === '1'
      ? t('auth.login.expired')
      : params.get('signedOut') === '1'
        ? t('auth.login.signedOut')
        : params.get('reset') === '1'
          ? t('auth.login.resetDone')
          : null;

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4"
      aria-labelledby="login-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="login-title" className="text-xl font-semibold">
          {t('auth.login.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('auth.login.subtitle')}</p>
      </div>
      {notice && !error ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <FormField label={t('auth.login.username')}>
        {(field) => (
          <Input
            {...field}
            ref={usernameRef}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('auth.login.password')}>
        {(field) => (
          <PasswordInput
            {...field}
            ref={passwordRef}
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showLabel={t('auth.login.showPassword')}
            hideLabel={t('auth.login.hidePassword')}
          />
        )}
      </FormField>
      <Button type="submit" className="w-full" disabled={login.isPending}>
        {login.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
      </Button>
      <Button asChild variant="link" className="self-center">
        <Link href="/forgot-password">{t('auth.login.forgot')}</Link>
      </Button>
    </form>
  );
}
