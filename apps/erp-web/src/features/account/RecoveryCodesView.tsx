'use client';
// Recovery codes, shown once (09 §1, P1-03): copy, download as .txt, and an explicit "I have
// saved these codes" before the dialog can be closed.
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@nexus/ui';
import { useId, useState } from 'react';

export interface RecoveryCodesViewProps {
  codes: string[];
  /** Shown in the downloaded file, e.g. the user's e-mail. */
  account: string;
  onDone: () => void;
}

export function RecoveryCodesView({ codes, account, onDone }: RecoveryCodesViewProps) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);
  const checkboxId = useId();
  const listId = useId();

  const fileText = () =>
    [t('security.codes.fileHeader', { app: t('app.name'), account }), '', ...codes, ''].join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      toast.success(t('security.codes.copied'));
    } catch {
      // Clipboard blocked (permissions, insecure context): the codes stay visible to copy.
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([fileText()], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'nexus-erp-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('security.codes.title')}</DialogTitle>
        <DialogDescription>{t('security.codes.description')}</DialogDescription>
      </DialogHeader>
      <p id={listId} className="sr-only">
        {t('security.codes.listLabel')}
      </p>
      <ol
        aria-labelledby={listId}
        data-testid="recovery-codes"
        className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-card border bg-surface-muted p-4 font-mono text-sm"
      >
        {codes.map((code) => (
          <li key={code} className="select-all">
            {code}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          {t('security.codes.copy')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={download}>
          {t('security.codes.download')}
        </Button>
      </div>
      <div className="flex min-h-6 items-center gap-3">
        <Checkbox
          id={checkboxId}
          checked={saved}
          onCheckedChange={(value) => setSaved(value === true)}
        />
        <label htmlFor={checkboxId} className="text-sm">
          {t('security.codes.saved')}
        </label>
      </div>
      <DialogFooter>
        <Button type="button" disabled={!saved} onClick={onDone}>
          {t('security.codes.done')}
        </Button>
      </DialogFooter>
    </>
  );
}
