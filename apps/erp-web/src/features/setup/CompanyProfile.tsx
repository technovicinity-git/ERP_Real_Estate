'use client';
// Company profile (P9-10, settings pattern 14 §4.6): the current company's name, legal name,
// BIN/TIN, trade licence and address — what money receipts, letters and certificates print.
// Save bar while dirty; a stale version says someone else saved; read-only without
// `core.company.update`.
import {
  isApiError,
  useCompanyProfile,
  usePermissions,
  useUpdateCompanyProfile,
} from '@nexus/api-client';
import type { CompanyProfile as Profile } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  PageHeader,
  SaveBar,
  toast,
  useUnsavedChangesPrompt,
} from '@nexus/ui';
import { z } from 'zod';

import { Field, setServerErrors, useZodForm } from '../../lib/form';
import { ErrorAlert, QueryState } from '../admin/common';

const REG_NO = /^$|^[0-9][0-9-]{3,29}$/;

const FormSchema = z
  .object({
    name: z.string().trim().min(1, 'form.required').max(200),
    legalName: z.string().trim().max(300),
    bin: z.string().trim().regex(REG_NO, 'setup.company.regNoInvalid'),
    tin: z.string().trim().regex(REG_NO, 'setup.company.regNoInvalid'),
    tradeLicense: z.string().trim().max(60),
    line1: z.string().trim().max(200),
    line2: z.string().trim().max(200),
    city: z.string().trim().max(100),
    postcode: z.string().trim().max(20),
    phone: z.string().trim().max(40),
    email: z.union([z.literal(''), z.email('setup.company.emailInvalid')]),
  })
  .refine(
    (v) => v.line1 !== '' || [v.line2, v.city, v.postcode, v.phone, v.email].every((x) => !x),
    { path: ['line1'], message: 'setup.company.line1Required' },
  );
type FormValues = z.input<typeof FormSchema>;

function valuesOf(p: Profile): FormValues {
  return {
    name: p.name,
    legalName: p.legalName ?? '',
    bin: p.bin ?? '',
    tin: p.tin ?? '',
    tradeLicense: p.tradeLicense ?? '',
    line1: p.address?.line1 ?? '',
    line2: p.address?.line2 ?? '',
    city: p.address?.city ?? '',
    postcode: p.address?.postcode ?? '',
    phone: p.address?.phone ?? '',
    email: p.address?.email ?? '',
  };
}

const orNull = (s: string) => (s.trim() ? s.trim() : null);

export function CompanyProfile() {
  const { t } = useI18n();
  const profile = useCompanyProfile();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 pb-24">
      <PageHeader title={t('setup.company.title')} description={t('setup.company.description')} />
      <QueryState
        isPending={profile.isPending}
        error={profile.error}
        onRetry={() => void profile.refetch()}
      >
        {profile.data ? <ProfileForm key={profile.data.version} profile={profile.data} /> : null}
      </QueryState>
    </div>
  );
}

function ProfileForm({ profile }: { profile: Profile }) {
  const { t } = useI18n();
  const { has } = usePermissions();
  const canEdit = has('core.company.update');
  const save = useUpdateCompanyProfile();
  const saved = valuesOf(profile);
  const form = useZodForm(FormSchema, { defaultValues: saved });
  const dirty = form.formState.isDirty;
  useUnsavedChangesPrompt(dirty);

  const submit = form.handleSubmit((v) => {
    save.mutate(
      {
        name: v.name,
        legalName: orNull(v.legalName),
        bin: orNull(v.bin),
        tin: orNull(v.tin),
        tradeLicense: orNull(v.tradeLicense),
        address: v.line1
          ? {
              line1: v.line1,
              line2: orNull(v.line2),
              city: orNull(v.city),
              postcode: orNull(v.postcode),
              phone: orNull(v.phone),
              email: orNull(v.email),
            }
          : null,
        version: profile.version,
      },
      {
        onSuccess: () => toast.success(t('admin.saved')),
        onError: (err) =>
          void setServerErrors(
            form,
            err,
            { bin: 'setup.company.regNoInvalid', tin: 'setup.company.regNoInvalid' },
            t,
          ),
      },
    );
  });

  const general =
    save.error && !(isApiError(save.error) && save.error.code === 'VALIDATION_FAILED')
      ? save.error
      : null;
  const ro = !canEdit;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-4"
    >
      <ErrorAlert error={general} />
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t('setup.company.identity')}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field form={form} name="name" label={t('setup.company.name')}>
            {(p) => <Input {...p} readOnly={ro} autoComplete="organization" />}
          </Field>
          <Field
            form={form}
            name="legalName"
            label={t('setup.company.legalName')}
            hint={t('setup.company.legalNameHint')}
          >
            {(p) => <Input {...p} readOnly={ro} />}
          </Field>
          <Field
            form={form}
            name="bin"
            label={t('setup.company.bin')}
            hint={t('setup.company.binHint')}
          >
            {(p) => <Input {...p} readOnly={ro} inputMode="numeric" className="font-mono" />}
          </Field>
          <Field form={form} name="tin" label={t('setup.company.tin')}>
            {(p) => <Input {...p} readOnly={ro} inputMode="numeric" className="font-mono" />}
          </Field>
          <Field form={form} name="tradeLicense" label={t('setup.company.tradeLicense')}>
            {(p) => <Input {...p} readOnly={ro} />}
          </Field>
          <div className="text-sm text-muted-foreground sm:self-end">
            {t('setup.company.code', { code: profile.code })} · {profile.baseCurrency}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t('setup.company.addressTitle')}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            form={form}
            name="line1"
            label={t('setup.company.line1')}
            className="sm:col-span-2"
          >
            {(p) => <Input {...p} readOnly={ro} autoComplete="address-line1" />}
          </Field>
          <Field
            form={form}
            name="line2"
            label={t('setup.company.line2')}
            className="sm:col-span-2"
          >
            {(p) => <Input {...p} readOnly={ro} autoComplete="address-line2" />}
          </Field>
          <Field form={form} name="city" label={t('setup.company.city')}>
            {(p) => <Input {...p} readOnly={ro} autoComplete="address-level2" />}
          </Field>
          <Field form={form} name="postcode" label={t('setup.company.postcode')}>
            {(p) => <Input {...p} readOnly={ro} inputMode="numeric" autoComplete="postal-code" />}
          </Field>
          <Field form={form} name="phone" label={t('setup.company.phone')}>
            {(p) => <Input {...p} readOnly={ro} type="tel" autoComplete="tel" />}
          </Field>
          <Field form={form} name="email" label={t('setup.company.email')}>
            {(p) => <Input {...p} readOnly={ro} type="email" autoComplete="email" />}
          </Field>
        </CardContent>
      </Card>
      {canEdit ? (
        <SaveBar
          dirty={dirty}
          message={t('admin.unsavedSome')}
          saveLabel={t('admin.save')}
          savingLabel={t('admin.saving')}
          discardLabel={t('admin.discard')}
          regionLabel={t('admin.unsavedRegion')}
          saving={save.isPending}
          onSave={() => void submit()}
          onDiscard={() => form.reset(saved)}
        />
      ) : null}
    </form>
  );
}
