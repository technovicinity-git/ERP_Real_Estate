'use client';
// Mandatory MFA enrolment (04 §7) on the first sign-in: scan the QR (or type the key), enter the
// code, save the recovery codes — then the temporary password is changed, or the console opens.
import { isApiError } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, Input, QrCode, Skeleton, toast } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { Field, useZodForm } from '../../lib/form';
import { safeNext } from '../../lib/safe-next';
import { authErrorMessage, restartSignIn } from './auth-errors';
import { useFinishEnrolment, useStartEnrolment, useVendorLogout } from './hooks';
import { CodeSchema } from './MfaForm';
import { RecoveryCodes } from './RecoveryCodes';

const EnrollSchema = z.object({ code: CodeSchema });

export function EnrollForm() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const start = useStartEnrolment();
  const finish = useFinishEnrolment();
  const logout = useVendorLogout();
  const [failure, setFailure] = useState<string | null>(null);
  const form = useZodForm(EnrollSchema, { defaultValues: { code: '' } });
  const started = useRef(false);

  const begin = () =>
    start.mutate(undefined, {
      onError: (err) => {
        restartSignIn(err, next);
      },
    });

  // One secret per visit (StrictMode would otherwise start twice).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  const submit = form.handleSubmit(({ code }) => {
    setFailure(null);
    finish.mutate(code, {
      onError: (err) => {
        if (isApiError(err) && err.code === 'VALIDATION_FAILED') {
          setFailure(t('auth.mfa.wrongCode'));
          form.resetField('code');
          form.setFocus('code');
          return;
        }
        if (restartSignIn(err, next)) return;
        setFailure(authErrorMessage(err, t));
      },
    });
  });

  if (finish.data) {
    const { user, recoveryCodes } = finish.data;
    return (
      <RecoveryCodes
        codes={recoveryCodes}
        account={user.email}
        doneLabel={t('cp.enroll.continue')}
        onDone={() => {
          toast.success(t('cp.enroll.done'));
          router.replace(
            user.mustChangePassword ? `/change-password?next=${encodeURIComponent(next)}` : next,
          );
        }}
      />
    );
  }

  const secret = start.data?.secret ?? '';
  const groupedSecret = secret.replace(/(.{4})/g, '$1 ').trim();
  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      toast.success(t('security.setup.keyCopied'));
    } catch {
      // Clipboard blocked: the key stays visible to copy by hand.
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-labelledby="enroll-title"
    >
      <div className="flex flex-col gap-1">
        <h1 id="enroll-title" className="text-xl font-semibold">
          {t('cp.enroll.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('cp.enroll.description')}</p>
      </div>
      <p className="text-sm">{t('security.setup.step1')}</p>
      {start.isError && !restartable(start.error) ? (
        <InlineAlert tone="danger">
          <span className="flex flex-wrap items-center gap-2">
            {t('security.setup.failed')}
            <Button type="button" variant="link" size="sm" onClick={begin}>
              {t('state.error.retry')}
            </Button>
          </span>
        </InlineAlert>
      ) : null}
      {start.data ? (
        <div className="flex flex-col items-center gap-3">
          <QrCode
            value={start.data.otpauthUri}
            label={t('security.setup.qrLabel', { app: t('cp.app.name') })}
            size={176}
          />
          <p className="text-center text-sm text-muted-foreground">{t('security.setup.manual')}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <code
              data-testid="mfa-secret"
              className="rounded-control bg-surface-muted px-2 py-1 font-mono text-sm break-all select-all"
            >
              {groupedSecret}
            </code>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyKey()}>
              {t('security.setup.copyKey')}
            </Button>
          </div>
        </div>
      ) : start.isPending ? (
        <div className="flex flex-col items-center gap-3" aria-busy="true">
          <Skeleton className="size-44" />
          <span className="sr-only">{t('security.setup.loading')}</span>
        </div>
      ) : null}
      <p className="text-sm">{t('security.setup.step2')}</p>
      {failure ? <InlineAlert tone="danger">{failure}</InlineAlert> : null}
      <Field form={form} name="code" label={t('auth.mfa.code')}>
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
      <Button type="submit" className="w-full" disabled={!start.data || finish.isPending}>
        {finish.isPending ? t('security.setup.confirming') : t('security.setup.confirm')}
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={() =>
          logout.mutate(undefined, { onSettled: () => window.location.assign('/login') })
        }
        disabled={logout.isPending}
      >
        {t('auth.mfa.cancel')}
      </Button>
    </form>
  );
}

function restartable(error: unknown) {
  return (
    isApiError(error) &&
    ['ACCOUNT_LOCKED', 'SESSION_EXPIRED', 'UNAUTHENTICATED'].includes(error.code)
  );
}
