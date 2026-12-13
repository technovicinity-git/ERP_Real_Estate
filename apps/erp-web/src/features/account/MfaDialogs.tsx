'use client';
// The three MFA dialogs of the Security page (09 §1, P1-03): set up (QR + key + code →
// recovery codes), create new recovery codes (code → codes), turn off (password + code).
import {
  isApiError,
  useDisableMfa,
  useEnableMfa,
  useRegenerateRecoveryCodes,
  useStartMfaSetup,
} from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineAlert,
  Input,
  PasswordInput,
  QrCode,
  Skeleton,
  toast,
} from '@nexus/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { z } from 'zod';

import { Field, setServerErrors, useZodForm, type ZodForm } from '../../lib/form';
import { loginErrorMessage } from '../auth/auth-errors';
import { CodeSchema } from '../auth/MfaChallengeForm';
import { RecoveryCodesView } from './RecoveryCodesView';

const CodeFormSchema = z.object({ code: CodeSchema });
/** Turning MFA off: the password, and a TOTP or recovery code (09 §1). */
const DisableSchema = z.object({
  password: z.string().min(1, 'form.required'),
  code: z.string().trim().min(6, 'auth.mfa.codeRequired').max(20, 'auth.mfa.codeRequired'),
});
/** Server `VALIDATION_FAILED` paths → messages on the fields. */
const SERVER_FIELDS = { code: 'auth.mfa.wrongCode', password: 'security.wrongPassword' } as const;

/** An error that isn't about one field (throttled, network…), shown above the form. */
function useGeneralError(error: unknown): string | null {
  const { t } = useI18n();
  if (!error) return null;
  if (isApiError(error) && error.code === 'VALIDATION_FAILED') return null;
  if (isApiError(error) && error.code === 'RATE_LIMITED') return t('security.throttled');
  return loginErrorMessage(error, t);
}

/** One 6-digit code field (numeric keyboard, one-time-code autofill). */
function CodeField({ form, label }: { form: ZodForm<typeof CodeFormSchema>; label: string }) {
  return (
    <Field form={form} name="code" label={label}>
      {(field) => (
        <Input
          {...field}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          className="max-w-48 font-mono text-lg tracking-[0.4em]"
        />
      )}
    </Field>
  );
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: string;
}

/**
 * A dialog whose body mounts fresh each time it opens (Radix unmounts closed content), so
 * every opening starts with empty fields. While recovery codes are on screen it can't be
 * closed by Esc/✕/outside click — only by "I have saved these codes" + Done.
 */
function CodesDialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: (lock: () => void, done: () => void) => ReactNode;
}) {
  const { t } = useI18n();
  const [locked, setLocked] = useState(false);
  const change = (next: boolean) => {
    if (!next && locked) return;
    onOpenChange(next);
  };
  const done = () => {
    setLocked(false);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        {children(() => setLocked(true), done)}
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------- set up

export function MfaSetupDialog({ open, onOpenChange, account }: DialogProps) {
  return (
    <CodesDialog open={open} onOpenChange={onOpenChange}>
      {(lock, done) => (
        <SetupBody
          account={account}
          onCodes={lock}
          onDone={done}
          onCancel={() => onOpenChange(false)}
        />
      )}
    </CodesDialog>
  );
}

function SetupBody({
  account,
  onCodes,
  onDone,
  onCancel,
}: {
  account: string;
  onCodes: () => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const start = useStartMfaSetup();
  const enable = useEnableMfa();
  const [codes, setCodes] = useState<string[] | null>(null);
  const form = useZodForm(CodeFormSchema, { defaultValues: { code: '' } });
  const general = useGeneralError(enable.error);
  const { mutate: startSetup } = start;

  // A fresh secret each time the dialog opens (this body mounts on open).
  useEffect(() => startSetup(), [startSetup]);

  const copyKey = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      toast.success(t('security.setup.keyCopied'));
    } catch {
      // Clipboard blocked: the key is visible and selectable.
    }
  };

  const submit = form.handleSubmit(({ code }) => {
    enable.mutate(code, {
      onSuccess: (res) => {
        setCodes(res.recoveryCodes);
        onCodes();
      },
      onError: (err) => {
        form.setValue('code', '');
        setServerErrors(form, err, SERVER_FIELDS, t);
      },
    });
  });

  if (codes) {
    // The success message waits for Done: a toast under the modal would be hidden by it.
    const finish = () => {
      onDone();
      toast.success(t('security.setup.enabled'));
    };
    return <RecoveryCodesView codes={codes} account={account} onDone={finish} />;
  }

  const secret = start.data?.secret ?? '';
  // Grouped in fours so it can be read and typed back.
  const groupedSecret = secret.replace(/(.{4})/g, '$1 ').trim();

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('security.setup.title')}</DialogTitle>
        <DialogDescription>{t('security.setup.step1')}</DialogDescription>
      </DialogHeader>
      {start.isError ? (
        <InlineAlert tone="danger">
          <span className="flex flex-wrap items-center gap-2">
            {t('security.setup.failed')}
            <Button type="button" variant="link" size="sm" onClick={() => startSetup()}>
              {t('state.error.retry')}
            </Button>
          </span>
        </InlineAlert>
      ) : null}
      {start.data ? (
        <div className="flex flex-col items-center gap-3">
          <QrCode
            value={start.data.otpauthUri}
            label={t('security.setup.qrLabel', { app: t('app.name') })}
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
            <Button type="button" variant="outline" size="sm" onClick={() => void copyKey(secret)}>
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
      {general ? <InlineAlert tone="danger">{general}</InlineAlert> : null}
      <CodeField form={form} label={t('auth.mfa.code')} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={!start.data || enable.isPending}>
          {enable.isPending ? t('security.setup.confirming') : t('security.setup.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}

// --------------------------------------------------------- new recovery codes

export function RegenerateCodesDialog({ open, onOpenChange, account }: DialogProps) {
  return (
    <CodesDialog open={open} onOpenChange={onOpenChange}>
      {(lock, done) => (
        <RegenerateBody
          account={account}
          onCodes={lock}
          onDone={done}
          onCancel={() => onOpenChange(false)}
        />
      )}
    </CodesDialog>
  );
}

function RegenerateBody({
  account,
  onCodes,
  onDone,
  onCancel,
}: {
  account: string;
  onCodes: () => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const regenerate = useRegenerateRecoveryCodes();
  const [codes, setCodes] = useState<string[] | null>(null);
  const form = useZodForm(CodeFormSchema, { defaultValues: { code: '' } });
  const general = useGeneralError(regenerate.error);

  useEffect(() => form.setFocus('code'), [form]);

  const submit = form.handleSubmit(({ code }) => {
    regenerate.mutate(code, {
      onSuccess: (res) => {
        setCodes(res.recoveryCodes);
        onCodes();
      },
      onError: (err) => {
        form.setValue('code', '');
        setServerErrors(form, err, SERVER_FIELDS, t);
      },
    });
  });

  if (codes) return <RecoveryCodesView codes={codes} account={account} onDone={onDone} />;

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('security.regenerate.title')}</DialogTitle>
        <DialogDescription>{t('security.regenerate.description')}</DialogDescription>
      </DialogHeader>
      {general ? <InlineAlert tone="danger">{general}</InlineAlert> : null}
      <CodeField form={form} label={t('auth.mfa.code')} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={regenerate.isPending}>
          {t('security.regenerate.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ------------------------------------------------------------------ turn off

export function DisableMfaDialog({ open, onOpenChange }: Omit<DialogProps, 'account'>) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <DisableBody onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function DisableBody({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const disable = useDisableMfa();
  const form = useZodForm(DisableSchema, { defaultValues: { password: '', code: '' } });
  const general = useGeneralError(disable.error);

  useEffect(() => form.setFocus('password'), [form]);

  const submit = form.handleSubmit((values) => {
    disable.mutate(values, {
      onSuccess: () => {
        toast.success(t('security.disable.done'));
        onClose();
      },
      onError: (err) => {
        const path = isApiError(err) ? err.details?.[0]?.path : undefined;
        if (path === 'password' || path === 'code') form.setValue(path, '');
        setServerErrors(form, err, SERVER_FIELDS, t);
      },
    });
  });

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('security.disable.title')}</DialogTitle>
        <DialogDescription>{t('security.disable.description')}</DialogDescription>
      </DialogHeader>
      {general ? <InlineAlert tone="danger">{general}</InlineAlert> : null}
      <Field form={form} name="password" label={t('security.disable.password')}>
        {(field) => (
          <PasswordInput
            {...field}
            autoComplete="current-password"
            showLabel={t('auth.login.showPassword')}
            hideLabel={t('auth.login.hidePassword')}
          />
        )}
      </Field>
      <Field form={form} name="code" label={t('security.disable.code')}>
        {(field) => (
          <Input
            {...field}
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={20}
            className="font-mono"
          />
        )}
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" variant="destructive" disabled={disable.isPending}>
          {disable.isPending ? t('security.disable.confirming') : t('security.disable.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}
