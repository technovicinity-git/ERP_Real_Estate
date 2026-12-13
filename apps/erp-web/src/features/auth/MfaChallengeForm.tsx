'use client';
// Second sign-in step (09 §1, P1-03): the 6-digit code from the authenticator app, or a
// recovery code. A malformed code is explained on the field; a wrong one in the alert, with the
// field cleared and focused. Locked or timed out → back to sign-in. "Cancel" signs out.
import { isApiError, useLogout, useVerifyMfa } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, Input } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { z } from 'zod';

import { Field, useZodForm } from '../../lib/form';
import { safeNext } from '../../lib/safe-next';
import { loginErrorMessage } from './auth-errors';

/** A 6-digit code; spaces typed by the user are ignored. */
export const CodeSchema = z
  .string()
  .transform((v) => v.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'auth.mfa.codeRequired'));

const AppSchema = z.object({ code: CodeSchema });
const RecoverySchema = z.object({
  code: z
    .string()
    .transform((v) => v.replace(/\s/g, ''))
    .pipe(z.string().min(10, 'auth.mfa.recoveryRequired')),
});

type Mode = 'app' | 'recovery';

export function MfaChallengeForm() {
  const [mode, setMode] = useState<Mode>('app');
  // A fresh form per mode: the field, its rules and its errors all change.
  return (
    <ChallengeForm
      key={mode}
      mode={mode}
      onSwitch={() => setMode((m) => (m === 'app' ? 'recovery' : 'app'))}
    />
  );
}

function ChallengeForm({ mode, onSwitch }: { mode: Mode; onSwitch: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const verify = useVerifyMfa();
  const logout = useLogout();
  const [failure, setFailure] = useState<string | null>(null);
  const form = useZodForm(mode === 'app' ? AppSchema : RecoverySchema, {
    defaultValues: { code: '' },
  });

  useEffect(() => form.setFocus('code'), [form]);

  const fail = (message: string) => {
    setFailure(message);
    form.resetField('code');
    form.setFocus('code');
  };

  const submit = form.handleSubmit(({ code }) => {
    setFailure(null);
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
        if (
          err.code === 'ACCOUNT_LOCKED' ||
          err.code === 'SESSION_EXPIRED' ||
          err.code === 'UNAUTHENTICATED'
        ) {
          // The pending session is over: start again from the password.
          const back = encodeURIComponent(next);
          window.location.assign(
            err.code === 'SESSION_EXPIRED'
              ? `/login?expired=1&next=${back}`
              : `/login?next=${back}`,
          );
          return;
        }
        fail(loginErrorMessage(err, t));
      },
    });
  });

  const cancel = () =>
    logout.mutate(undefined, { onSettled: () => window.location.assign('/login') });

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-labelledby="mfa-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="mfa-title" className="text-xl font-semibold">
          {t('auth.mfa.title')}
        </h1>
        <p className="text-sm text-muted-foreground">
          {mode === 'app' ? t('auth.mfa.subtitle') : t('auth.mfa.recoverySubtitle')}
        </p>
      </div>
      {failure ? <InlineAlert tone="danger">{failure}</InlineAlert> : null}
      <Field
        form={form}
        name="code"
        label={mode === 'app' ? t('auth.mfa.code') : t('auth.mfa.recoveryCode')}
      >
        {(field) =>
          mode === 'app' ? (
            <Input
              {...field}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              className="font-mono text-lg tracking-[0.4em]"
            />
          ) : (
            <Input
              {...field}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={20}
              className="font-mono"
            />
          )
        }
      </Field>
      <Button type="submit" className="w-full" disabled={verify.isPending}>
        {verify.isPending ? t('auth.mfa.submitting') : t('auth.mfa.submit')}
      </Button>
      <Button type="button" variant="link" onClick={onSwitch}>
        {mode === 'app' ? t('auth.mfa.useRecovery') : t('auth.mfa.useApp')}
      </Button>
      <Button type="button" variant="ghost" onClick={cancel} disabled={logout.isPending}>
        {t('auth.mfa.cancel')}
      </Button>
    </form>
  );
}
