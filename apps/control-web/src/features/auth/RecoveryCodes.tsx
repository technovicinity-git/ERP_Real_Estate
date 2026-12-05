'use client';
// Recovery codes, shown once: copy, download as .txt, and "I have saved these codes" before
// the user can go on.
import { useI18n } from '@nexus/i18n/react';
import { Button, Checkbox, toast } from '@nexus/ui';
import { useId, useState } from 'react';

export function RecoveryCodes({
  codes,
  account,
  onDone,
  doneLabel,
}: {
  codes: string[];
  account: string;
  onDone: () => void;
  doneLabel: string;
}) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);
  const checkboxId = useId();
  const titleId = useId();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      toast.success(t('security.codes.copied'));
    } catch {
      // Clipboard blocked: the codes stay visible to copy by hand.
    }
  };

  const download = () => {
    const text = [
      t('security.codes.fileHeader', { app: t('cp.app.name'), account }),
      '',
      ...codes,
      '',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'nexus-control-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-lg font-semibold">
          {t('security.codes.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('security.codes.description')}</p>
      </div>
      <ol
        aria-label={t('security.codes.listLabel')}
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
      <Button type="button" disabled={!saved} onClick={onDone}>
        {doneLabel}
      </Button>
    </section>
  );
}
