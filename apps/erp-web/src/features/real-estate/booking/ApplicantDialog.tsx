'use client';
// Create-applicant dialog (wireframe re-booking-wizard §2 step 2): name, phone, NID and the booking
// profile. While typing, customers with the same phone or NID are listed: "Use this applicant",
// or "Create anyway" with a reason (audited).
import { isApiError, useApplicantDuplicates, useCreateApplicant } from '@nexus/api-client';
import type { ApplicantMatch } from '@nexus/contracts';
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
  Textarea,
} from '@nexus/ui';
import { type FormEvent, useState } from 'react';

const PHONE = /^\+?[0-9 -]{6,20}$/;
const NID = /^(?:\d{10}|\d{13}|\d{17})$/;

export interface PickedApplicant {
  id: string;
  name: string;
}

export function ApplicantDialog({
  open,
  onOpenChange,
  onPicked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPicked: (a: PickedApplicant) => void;
}) {
  const { t } = useI18n();
  const create = useCreateApplicant();
  const [v, setV] = useState({
    name: '',
    phone: '',
    nid: '',
    fatherName: '',
    presentAddress: '',
  });
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const dups = useApplicantDuplicates(v.phone, v.nid);
  const matches: ApplicantMatch[] = dups.data ?? [];
  const errors = {
    name: !v.name.trim() ? t('re.applicant.required') : null,
    phone: !PHONE.test(v.phone.trim()) ? t('re.hold.phoneInvalid') : null,
    nid: v.nid && !NID.test(v.nid.trim()) ? t('re.applicant.nidInvalid') : null,
    reason: matches.length && !reason.trim() ? t('re.applicant.reasonRequired') : null,
  };
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((x) => ({ ...x, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    create.mutate(
      {
        name: v.name.trim(),
        phone: v.phone.trim(),
        ...(v.nid ? { nid: v.nid.trim() } : {}),
        ...(v.fatherName ? { fatherName: v.fatherName.trim() } : {}),
        ...(v.presentAddress ? { presentAddress: v.presentAddress.trim() } : {}),
        ...(matches.length ? { duplicateReason: reason.trim() } : {}),
      },
      {
        onSuccess: (out) => {
          onPicked({ id: out.id, name: out.name });
          onOpenChange(false);
        },
      },
    );
  };
  const show = (k: keyof typeof errors) => (tried ? errors[k] : null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.applicant.title')}</DialogTitle>
            <DialogDescription>{t('re.applicant.description')}</DialogDescription>
          </DialogHeader>
          <FormField label={t('re.applicant.name')} error={show('name')}>
            {(p) => <Input {...p} value={v.name} onChange={set('name')} autoComplete="off" />}
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('re.hold.phone')} error={show('phone')}>
              {(p) => <Input {...p} value={v.phone} onChange={set('phone')} inputMode="tel" />}
            </FormField>
            <FormField label={t('re.applicant.nid')} error={show('nid')}>
              {(p) => <Input {...p} value={v.nid} onChange={set('nid')} inputMode="numeric" />}
            </FormField>
          </div>
          {matches.length ? (
            <div
              role="status"
              className="flex flex-col gap-2 rounded-card border border-warning p-3"
            >
              <p className="text-sm font-medium">{t('re.applicant.matches')}</p>
              <ul className="flex flex-col gap-1">
                {matches.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>
                      {m.name} · {m.code} ·{' '}
                      {m.matchedOn === 'nid'
                        ? t('re.applicant.sameNid')
                        : t('re.applicant.samePhone')}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onPicked({ id: m.id, name: m.name });
                        onOpenChange(false);
                      }}
                    >
                      {t('re.applicant.useThis')}
                      <span className="sr-only"> {m.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
              <FormField label={t('re.applicant.reason')} error={show('reason')}>
                {(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
              </FormField>
            </div>
          ) : null}
          <FormField label={t('re.applicant.father')}>
            {(p) => <Input {...p} value={v.fatherName} onChange={set('fatherName')} />}
          </FormField>
          <FormField label={t('re.applicant.address')}>
            {(p) => (
              <Textarea {...p} rows={2} value={v.presentAddress} onChange={set('presentAddress')} />
            )}
          </FormField>
          {create.error ? (
            <InlineAlert tone="danger">
              {isApiError(create.error) ? create.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {matches.length ? t('re.applicant.createAnyway') : t('re.applicant.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
