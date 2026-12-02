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
  FormField,
  InlineAlert,
  Input,
  PasswordInput,
  QrCode,
  Skeleton,
  toast,
} from '@nexus/ui';
import { type FormEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';

import { loginErrorMessage } from '../auth/auth-errors';
import { RecoveryCodesView } from './RecoveryCodesView';

type Translate = ReturnType<typeof useI18n>['t'];

/** Server answer → message for the field it concerns (or the whole form). */
function mfaError(
  error: unknown,
  t: Translate,
): { field: 'password' | 'code' | null; message: string } {
  if (isApiError(error)) {
    if (error.code === 'VALIDATION_FAILED') {
      const path = error.details?.[0]?.path;
      if (path === 'password') return { field: 'password', message: t('security.wrongPassword') };
      return { field: 'code', message: t('auth.mfa.wrongCode') };
    }
    if (error.code === 'RATE_LIMITED') return { field: null, message: t('security.throttled') };
  }
  return { field: null, message: loginErrorMessage(error, t) };
}

/** One 6-digit code field (numeric keyboard, one-time-code autofill). */
function CodeField({
  value,
  onChange,
  error,
  label,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  error: string | undefined;
  label: string;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <FormField label={label} error={error}>
      {(field) => (
        <Input
          {...field}
          ref={inputRef}
          name="one-time-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          className="max-w-48 font-mono text-lg tracking-[0.4em]"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d ]/g, ''))}
        />
      )}
    </FormField>
  );
}

type FormError = { field: 'password' | 'code' | null; message: string } | null;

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
  const [code, setCode] = useState('');
  const [error, setError] = useState<FormError>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(value)) {
      setError({ field: 'code', message: t('auth.mfa.codeRequired') });
      codeRef.current?.focus();
      return;
    }
    enable.mutate(value, {
      onSuccess: (res) => {
        setCodes(res.recoveryCodes);
        onCodes();
      },
      onError: (err) => {
        setError(mfaError(err, t));
        setCode('');
        codeRef.current?.focus();
      },
    });
  };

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
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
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
      {error && !error.field ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <CodeField
        label={t('auth.mfa.code')}
        value={code}
        onChange={setCode}
        error={error?.field ? error.message : undefined}
        inputRef={codeRef}
      />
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
  const [code, setCode] = useState('');
  const [error, setError] = useState<FormError>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => codeRef.current?.focus(), []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(value)) {
      setError({ field: 'code', message: t('auth.mfa.codeRequired') });
      codeRef.current?.focus();
      return;
    }
    regenerate.mutate(value, {
      onSuccess: (res) => {
        setCodes(res.recoveryCodes);
        onCodes();
      },
      onError: (err) => {
        setError(mfaError(err, t));
        setCode('');
        codeRef.current?.focus();
      },
    });
  };

  if (codes) return <RecoveryCodesView codes={codes} account={account} onDone={onDone} />;

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('security.regenerate.title')}</DialogTitle>
        <DialogDescription>{t('security.regenerate.description')}</DialogDescription>
      </DialogHeader>
      {error && !error.field ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <CodeField
        label={t('auth.mfa.code')}
        value={code}
        onChange={setCode}
        error={error?.field ? error.message : undefined}
        inputRef={codeRef}
      />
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
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<FormError>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError({ field: 'password', message: t('security.wrongPassword') });
      passwordRef.current?.focus();
      return;
    }
    if (code.trim().length < 6) {
      setError({ field: 'code', message: t('auth.mfa.codeRequired') });
      codeRef.current?.focus();
      return;
    }
    disable.mutate(
      { password, code: code.trim() },
      {
        onSuccess: () => {
          toast.success(t('security.disable.done'));
          onClose();
        },
        onError: (err) => {
          const found = mfaError(err, t);
          setError(found);
          if (found.field === 'password') {
            setPassword('');
            passwordRef.current?.focus();
          } else {
            setCode('');
            codeRef.current?.focus();
          }
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('security.disable.title')}</DialogTitle>
        <DialogDescription>{t('security.disable.description')}</DialogDescription>
      </DialogHeader>
      {error && !error.field ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
      <FormField
        label={t('security.disable.password')}
        error={error?.field === 'password' ? error.message : undefined}
      >
        {(field) => (
          <PasswordInput
            {...field}
            ref={passwordRef}
            name="current-password"
            autoComplete="current-password"
            showLabel={t('auth.login.showPassword')}
            hideLabel={t('auth.login.hidePassword')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </FormField>
      <FormField
        label={t('security.disable.code')}
        error={error?.field === 'code' ? error.message : undefined}
      >
        {(field) => (
          <Input
            {...field}
            ref={codeRef}
            name="one-time-code"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={20}
            className="font-mono"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
      </FormField>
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
