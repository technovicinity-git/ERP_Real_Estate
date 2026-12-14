'use client';
// Lead capture keys (P5-05): the list (generic, label/source/active editable) and "New key". The
// key is shown once with a copy button and a sample request; only its hash is stored, so a lost
// key is replaced, not recovered.
import { isApiError, useCan, useCreateCaptureKey } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon } from '@nexus/icons';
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
  toast,
} from '@nexus/ui';
import { type FormEvent, useState } from 'react';

import { EntityListPage } from '../metadata/EntityListPage';

export function CaptureKeys() {
  const { t } = useI18n();
  const canCreate = useCan('crm.capture_key.create');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      {canCreate ? (
        <div className="flex justify-end">
          <Button type="button" onClick={() => setOpen(true)}>
            <PlusIcon size={16} />
            {t('crm.keys.new')}
          </Button>
        </div>
      ) : null}
      <EntityListPage entityKey="crm.capture_key" />
      {open ? <NewKeyDialog onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function NewKeyDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const create = useCreateCaptureKey();
  const [label, setLabel] = useState('');
  const [tried, setTried] = useState(false);
  const key = create.data?.key ?? null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (label.trim()) create.mutate({ label: label.trim() });
  };
  const sample = `curl -X POST ${typeof window === 'undefined' ? '' : window.location.origin}/api/v1/public/crm/leads \\
  -H "X-Api-Key: ${key ?? ''}" -H "Content-Type: application/json" \\
  -d '{"name":"…","phone":"01711-000000","message":"…"}'`;
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-xl">
        {key ? (
          <div className="flex flex-col gap-3">
            <DialogHeader>
              <DialogTitle>{t('crm.keys.created')}</DialogTitle>
              <DialogDescription>{t('crm.keys.onceOnly')}</DialogDescription>
            </DialogHeader>
            <FormField label={t('crm.keys.key')}>
              {(p) => <Input {...p} readOnly value={key} className="font-mono text-xs" />}
            </FormField>
            <pre className="relative overflow-x-auto rounded-control bg-muted p-2 text-xs">
              {sample}
            </pre>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(key)
                    .then(() => toast.success(t('crm.keys.copied')))
                }
              >
                {t('crm.keys.copy')}
              </Button>
              <Button type="button" onClick={onClose}>
                {t('crm.keys.done')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-3">
            <DialogHeader>
              <DialogTitle>{t('crm.keys.new')}</DialogTitle>
              <DialogDescription>{t('crm.keys.description')}</DialogDescription>
            </DialogHeader>
            <FormField
              label={t('crm.keys.label')}
              error={tried && !label.trim() ? t('re.applicant.required') : null}
            >
              {(p) => <Input {...p} value={label} onChange={(e) => setLabel(e.target.value)} />}
            </FormField>
            {create.error ? (
              <InlineAlert tone="danger">
                {isApiError(create.error) ? create.error.message : t('errors.network')}
              </InlineAlert>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('entity.cancel')}
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {t('crm.keys.create')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
