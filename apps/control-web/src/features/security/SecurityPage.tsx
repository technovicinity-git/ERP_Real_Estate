'use client';
// Account security (04 §7): two-step verification is on and required (no way to turn it off),
// new recovery codes with a current code, the password change.
import { isApiError } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineAlert,
  Input,
  PageHeader,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';
import { z } from 'zod';

import { Field, useZodForm } from '../../lib/form';
import { useRegenerateRecoveryCodes, useVendorMe } from '../auth/hooks';
import { CodeSchema } from '../auth/MfaForm';
import { RecoveryCodes } from '../auth/RecoveryCodes';

export function SecurityPage() {
  const { t } = useI18n();
  const me = useVendorMe();
  const [regenOpen, setRegenOpen] = useState(false);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader title={t('security.title')} description={t('cp.security.description')} />
      <section
        aria-labelledby="mfa-heading"
        className="flex flex-col gap-3 rounded-card border bg-surface p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="mfa-heading" className="text-base font-semibold">
            {t('security.mfa.title')}
          </h2>
          <Badge>{t('security.mfa.on')}</Badge>
          <Badge variant="outline">{t('cp.security.required')}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{t('cp.security.mfaText')}</p>
        <div>
          <Button type="button" variant="outline" onClick={() => setRegenOpen(true)}>
            {t('security.mfa.regenerate')}
          </Button>
        </div>
      </section>
      <section
        aria-labelledby="password-heading"
        className="flex flex-col gap-3 rounded-card border bg-surface p-4 sm:p-6"
      >
        <h2 id="password-heading" className="text-base font-semibold">
          {t('cp.security.passwordTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('cp.security.passwordText')}</p>
        <div>
          <Button asChild variant="outline">
            <Link href="/change-password?next=/security">{t('auth.password.submit')}</Link>
          </Button>
        </div>
      </section>
      <RegenerateDialog
        open={regenOpen}
        onOpenChange={setRegenOpen}
        account={me.data?.user.email ?? ''}
      />
    </div>
  );
}

const RegenSchema = z.object({ code: CodeSchema });

function RegenerateDialog({
  open,
  onOpenChange,
  account,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: string;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('security.cancel')}>
        {open ? <RegenerateBody account={account} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RegenerateBody({ account, onClose }: { account: string; onClose: () => void }) {
  const { t } = useI18n();
  const regen = useRegenerateRecoveryCodes();
  const form = useZodForm(RegenSchema, { defaultValues: { code: '' } });
  const submit = form.handleSubmit(({ code }) =>
    regen.mutate(code, { onError: () => form.resetField('code') }),
  );

  if (regen.data) {
    return (
      <>
        <DialogHeader className="sr-only">
          <DialogTitle>{t('security.codes.title')}</DialogTitle>
          <DialogDescription>{t('security.codes.description')}</DialogDescription>
        </DialogHeader>
        <RecoveryCodes
          codes={regen.data.recoveryCodes}
          account={account}
          onDone={onClose}
          doneLabel={t('security.codes.done')}
        />
      </>
    );
  }
  const error = regen.error
    ? isApiError(regen.error) && regen.error.code === 'VALIDATION_FAILED'
      ? t('auth.mfa.wrongCode')
      : isApiError(regen.error) && regen.error.code === 'RATE_LIMITED'
        ? t('security.throttled')
        : t('errors.unexpectedNoRef')
    : null;
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('security.regenerate.title')}</DialogTitle>
        <DialogDescription>{t('security.regenerate.description')}</DialogDescription>
      </DialogHeader>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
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
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={regen.isPending}>
          {t('security.regenerate.confirm')}
        </Button>
      </DialogFooter>
    </form>
  );
}
