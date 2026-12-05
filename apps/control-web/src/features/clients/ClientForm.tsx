'use client';
// Client profile form (04 §1: company, contacts, trade license, BIN, contract dates, sales owner,
// notes) — in a dialog for "New client", inline on the client's Details tab.
import type { Client } from '@nexus/control-contracts';
import { CLIENT_STATUSES } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
  toast,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../lib/form';
import { ErrorAlert } from '../console/common';
import { useSaveClient } from '../console/hooks';

const optional = z.string().trim().max(500);
const date = z.string().refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'form.invalid');

const ClientFormSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/, 'cp.clients.codeRule'),
    name: z.string().trim().min(1, 'form.required').max(200),
    legalName: optional,
    bin: optional,
    tin: optional,
    tradeLicense: optional,
    address: optional,
    contactName: optional,
    contactEmail: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'cp.clients.emailRule'),
    contactPhone: optional,
    salesOwner: optional,
    contractStart: date,
    contractEnd: date,
    status: z.enum(CLIENT_STATUSES),
    notes: z.string().max(4000),
  })
  .refine((v) => !v.contractStart || !v.contractEnd || v.contractEnd >= v.contractStart, {
    path: ['contractEnd'],
    message: 'cp.clients.contractRule',
  });

type Values = z.input<typeof ClientFormSchema>;

const toValues = (c?: Client): Values => ({
  code: c?.code ?? '',
  name: c?.name ?? '',
  legalName: c?.legalName ?? '',
  bin: c?.bin ?? '',
  tin: c?.tin ?? '',
  tradeLicense: c?.tradeLicense ?? '',
  address: c?.address ?? '',
  contactName: c?.contacts[0]?.name ?? '',
  contactEmail: c?.contacts[0]?.email ?? '',
  contactPhone: c?.contacts[0]?.phone ?? '',
  salesOwner: c?.salesOwner ?? '',
  contractStart: c?.contractStart ?? '',
  contractEnd: c?.contractEnd ?? '',
  status: c?.status ?? 'active',
  notes: c?.notes ?? '',
});

export function ClientForm({
  client,
  onSaved,
  onCancel,
}: {
  client?: Client;
  onSaved: (c: Client) => void;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const save = useSaveClient(client?.id);
  const form = useZodForm(ClientFormSchema, { defaultValues: toValues(client) });
  const submit = form.handleSubmit((v) => {
    const others = client?.contacts.slice(1) ?? [];
    save.mutate(
      {
        code: v.code,
        name: v.name,
        legalName: v.legalName,
        bin: v.bin,
        tin: v.tin,
        tradeLicense: v.tradeLicense,
        address: v.address,
        salesOwner: v.salesOwner,
        notes: v.notes,
        contractStart: v.contractStart || null,
        contractEnd: v.contractEnd || null,
        status: v.status,
        contacts: [
          ...(v.contactName
            ? [
                {
                  name: v.contactName,
                  ...(v.contactEmail ? { email: v.contactEmail } : {}),
                  ...(v.contactPhone ? { phone: v.contactPhone } : {}),
                },
              ]
            : []),
          ...others,
        ],
        ...(client ? { version: client.version } : {}),
      },
      {
        onSuccess: (saved) => {
          toast.success(t('cp.saved'));
          form.reset(toValues(saved));
          onSaved(saved);
        },
      },
    );
  });
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <ErrorAlert error={save.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field form={form} name="code" label={t('cp.clients.code')} hint={t('cp.clients.codeHint')}>
          {(p) => <Input {...p} autoCapitalize="characters" className="font-mono" />}
        </Field>
        <Field form={form} name="name" label={t('cp.clients.name')}>
          {(p) => <Input {...p} />}
        </Field>
        <Field form={form} name="legalName" label={t('cp.clients.legalName')}>
          {(p) => <Input {...p} />}
        </Field>
        <SelectField
          form={form}
          name="status"
          label={t('cp.clients.status')}
          options={CLIENT_STATUSES.map((s) => ({ value: s, label: t(`cp.status.${s}`) }))}
        />
        <Field form={form} name="bin" label={t('cp.clients.bin')}>
          {(p) => <Input {...p} />}
        </Field>
        <Field form={form} name="tin" label={t('cp.clients.tin')}>
          {(p) => <Input {...p} />}
        </Field>
        <Field form={form} name="tradeLicense" label={t('cp.clients.tradeLicense')}>
          {(p) => <Input {...p} />}
        </Field>
        <Field form={form} name="salesOwner" label={t('cp.clients.salesOwner')}>
          {(p) => <Input {...p} />}
        </Field>
        <Field form={form} name="contactName" label={t('cp.clients.contactName')}>
          {(p) => <Input {...p} autoComplete="off" />}
        </Field>
        <Field form={form} name="contactEmail" label={t('cp.clients.contactEmail')}>
          {(p) => <Input {...p} type="email" autoComplete="off" />}
        </Field>
        <Field form={form} name="contactPhone" label={t('cp.clients.contactPhone')}>
          {(p) => <Input {...p} type="tel" autoComplete="off" />}
        </Field>
        <Field form={form} name="address" label={t('cp.clients.address')}>
          {(p) => <Input {...p} />}
        </Field>
        <Field form={form} name="contractStart" label={t('cp.clients.contractStart')}>
          {(p) => <Input {...p} type="date" />}
        </Field>
        <Field form={form} name="contractEnd" label={t('cp.clients.contractEnd')}>
          {(p) => <Input {...p} type="date" />}
        </Field>
      </div>
      <Field form={form} name="notes" label={t('cp.clients.notes')}>
        {(p) => <Textarea {...p} rows={3} />}
      </Field>
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t('cp.cancel')}
          </Button>
        ) : null}
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? t('cp.saving') : t('cp.save')}
        </Button>
      </div>
    </form>
  );
}

export function ClientDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
        closeLabel={t('cp.cancel')}
      >
        <DialogHeader>
          <DialogTitle>{t('cp.clients.new')}</DialogTitle>
          <DialogDescription>{t('cp.clients.newHint')}</DialogDescription>
        </DialogHeader>
        {open ? (
          <ClientForm
            onSaved={(c) => router.push(`/clients/${c.id}`)}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
        <DialogFooter className="hidden" />
      </DialogContent>
    </Dialog>
  );
}
