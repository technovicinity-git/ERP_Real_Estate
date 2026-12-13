'use client';
// Import a role file (09 §2.6 #9, wireframe §2.7): pick a .json/.xlsx exported by Nexus ERP →
// preview what would change (and what is left out) → create a new role or replace the one
// with the same key. Every check of an edit applies; a high-risk result waits for approval.
import { useImportPreview, useImportRole } from '@nexus/api-client';
import type { ImportPreviewResponse } from '@nexus/contracts';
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
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { useId } from 'react';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../../lib/form';
import { announceWrite, ErrorAlert, SCOPE_KEYS, useLabel } from '../common';
import { keyFromName } from './RoleFormDialog';

const ACCEPT =
  '.json,.xlsx,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function ImportRoleDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const preview = useImportPreview();
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) preview.reset();
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        closeLabel={t('shell.nav.close')}
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t('admin.import.title')}</DialogTitle>
          <DialogDescription>{t('admin.import.description')}</DialogDescription>
        </DialogHeader>
        {preview.data ? (
          <ApplyStep
            preview={preview.data}
            onBack={() => preview.reset()}
            onDone={() => close(false)}
          />
        ) : (
          <PickStep
            busy={preview.isPending}
            error={preview.error}
            onPick={(file) => preview.mutate(file)}
            onCancel={() => close(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PickStep({
  busy,
  error,
  onPick,
  onCancel,
}: {
  busy: boolean;
  error: unknown;
  onPick: (file: File) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  // Browsers may not know the .json/.xlsx type; name it from the extension.
  const typed = (file: File) => {
    if (file.type) return file;
    const type = file.name.toLowerCase().endsWith('.xlsx')
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'application/json';
    return new File([file], file.name, { type });
  };
  return (
    <div className="flex flex-col gap-4">
      <ErrorAlert error={error} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {t('admin.import.file')}
        </label>
        <Input
          id={id}
          type="file"
          accept={ACCEPT}
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onPick(typed(file));
          }}
        />
        <span className="text-xs text-muted-foreground">{t('admin.import.fileHint')}</span>
      </div>
      {busy ? (
        <p role="status" className="text-sm">
          {t('admin.import.reading')}
        </p>
      ) : null}
      <DialogFooter>
        <Button variant="ghost" onClick={onCancel}>
          {t('security.cancel')}
        </Button>
      </DialogFooter>
    </div>
  );
}

const ApplySchema = z.object({
  mode: z.enum(['create', 'replace']),
  en: z.string().trim().max(200, 'form.invalid'),
  key: z.string().trim(),
});

function ApplyStep({
  preview,
  onBack,
  onDone,
}: {
  preview: ImportPreviewResponse;
  onBack: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const label = useLabel();
  const router = useRouter();
  const importRole = useImportRole();
  const canReplace = !!preview.existing && !preview.existing.isSystem;
  const schema = ApplySchema.superRefine((v, ctx) => {
    if (v.mode !== 'create') return;
    if (!v.en) ctx.addIssue({ code: 'custom', path: ['en'], message: 'form.required' });
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(v.key)) {
      ctx.addIssue({ code: 'custom', path: ['key'], message: 'admin.roles.keyInvalid' });
    }
  });
  const file = preview.file;
  const form = useZodForm(schema, {
    defaultValues: {
      mode: canReplace ? 'replace' : 'create',
      en: preview.existing
        ? t('admin.roles.copyOf', { role: label(file.role.name) })
        : file.role.name.en,
      key: preview.existing ? keyFromName(`${file.role.key}_copy`) : file.role.key,
    },
  });
  const mode = form.watch('mode');

  const submit = form.handleSubmit((v) => {
    importRole.mutate(
      v.mode === 'create'
        ? {
            file,
            mode: 'create',
            key: v.key,
            name: { en: v.en, ...(file.role.name.bn ? { bn: file.role.name.bn } : {}) },
          }
        : { file, mode: 'replace' },
      {
        onSuccess: (res) => {
          announceWrite(res, t, 'admin.import.done');
          onDone();
          const id = res.id ?? (v.mode === 'replace' ? preview.existing?.id : undefined);
          if (id && !res.pending) router.push(`/admin/roles/${id}`);
        },
      },
    );
  });

  const changes = mode === 'create' && preview.existing ? null : preview.changes;

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <ErrorAlert error={importRole.error} />
      <p className="text-sm">
        {t('admin.import.summary', {
          role: label(file.role.name),
          grants: file.grants.length,
          fields: file.fieldAccess.length,
        })}
      </p>
      {preview.dropped.length ? (
        <InlineAlert tone="warning">
          {t('admin.import.dropped')}
          <ul className="mt-1 list-disc ps-5">
            {preview.dropped.map((d) => (
              <li key={d.key}>
                <span className="font-mono text-xs">{d.key}</span> —{' '}
                {d.reason === 'vendor_locked'
                  ? t('admin.import.vendorLocked')
                  : t('admin.import.unknown')}
              </li>
            ))}
          </ul>
        </InlineAlert>
      ) : null}
      {preview.existing ? (
        <SelectField
          form={form}
          name="mode"
          label={t('admin.import.mode')}
          options={[
            ...(canReplace
              ? [
                  {
                    value: 'replace',
                    label: t('admin.import.replace', { role: label(preview.existing.name) }),
                  },
                ]
              : []),
            { value: 'create', label: t('admin.import.createNew') },
          ]}
        />
      ) : null}
      {preview.existing?.isSystem ? (
        <InlineAlert tone="info">{t('admin.import.systemRole')}</InlineAlert>
      ) : null}
      {mode === 'create' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field form={form} name="en" label={t('admin.roles.nameEn')}>
            {(f) => <Input {...f} />}
          </Field>
          <Field
            form={form}
            name="key"
            label={t('admin.roles.key')}
            hint={t('admin.roles.keyHint')}
          >
            {(f) => <Input {...f} className="font-mono" autoCapitalize="none" spellCheck={false} />}
          </Field>
        </div>
      ) : null}
      {changes ? (
        <section aria-labelledby="import-changes" className="flex flex-col gap-2">
          <h3 id="import-changes" className="text-sm font-semibold">
            {t('admin.import.changes', { count: changes.length + preview.fieldChanges.length })}
          </h3>
          {changes.length || preview.fieldChanges.length ? (
            <ul className="max-h-56 overflow-y-auto rounded-control border p-2 text-sm">
              {changes.map((c) => (
                <li key={c.key} className="flex flex-wrap gap-2 py-0.5">
                  <span className="font-mono text-xs">{c.key}</span>
                  <span className="text-muted-foreground">
                    {c.before ? t(SCOPE_KEYS[c.before.scope]) : t('admin.compare.notGranted')} →{' '}
                    {c.after ? t(SCOPE_KEYS[c.after.scope]) : t('admin.import.removed')}
                  </span>
                </li>
              ))}
              {preview.fieldChanges.map((f) => (
                <li key={`${f.entity}.${f.field}`} className="flex flex-wrap gap-2 py-0.5">
                  <span className="font-mono text-xs">
                    {f.entity}.{f.field}
                  </span>
                  <span className="text-muted-foreground">
                    {f.before ?? 'edit'} → {f.after ?? 'edit'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('admin.import.noChanges')}</p>
          )}
        </section>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onBack}>
          {t('admin.import.back')}
        </Button>
        <Button type="submit" disabled={importRole.isPending}>
          {importRole.isPending ? t('admin.saving') : t('admin.import.apply')}
        </Button>
      </DialogFooter>
    </form>
  );
}
