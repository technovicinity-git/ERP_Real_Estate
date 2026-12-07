'use client';
// Register a member (P5b-03, group-housing.md §2): one record per person. A new person is
// checked against everyone on file by phone and NID: someone already a member is refused; a
// person on file who isn't a member yet (e.g. a customer) is offered instead of a duplicate.
// "Register and sell units" (P5b-04) continues to the unit sale with the new member chosen.
import { isApiError, useCan, useRegisterMember } from '@nexus/api-client';
import { todayIn } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import { Button, FormField, InlineAlert, Input, PageHeader, Textarea, toast } from '@nexus/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useId, useRef, useState } from 'react';

type Values = Record<string, string>;
const FIELDS = [
  'name',
  'nameBn',
  'phone',
  'nid',
  'email',
  'address',
  'registeredOn',
  'notes',
] as const;

export function RegisterMember() {
  const { t } = useI18n();
  const id = useId();
  const router = useRouter();
  const register = useRegisterMember();
  const canSell = useCan('gh.unit_sale.create');
  const fromSale = useSearchParams().get('sell') === '1';
  // Which submit button was used: register only, or register and go on to sell units.
  const andSell = useRef(false);
  const [v, setV] = useState<Values>({ registeredOn: todayIn() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [match, setMatch] = useState<{ partyId: string; who: string; message: string } | null>(
    null,
  );
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));

  const done = (memberId: string, memberNo: string) => {
    toast.success(t('gh.member.registered', { no: memberNo }));
    router.push(
      andSell.current
        ? `/group-housing/unit-sales/new?memberId=${memberId}`
        : `/e/group_housing/member/${memberId}`,
    );
  };
  const onError = (error: unknown) => {
    if (isApiError(error) && error.rule === 'duplicate_person') {
      const partyId = error.details?.find((d) => d.path === 'partyId')?.message ?? '';
      const who = error.details?.find((d) => d.code === 'duplicate_person')?.message ?? '';
      setMatch({ partyId, who, message: error.message });
      return;
    }
    if (isApiError(error) && error.details?.length) {
      const mapped: Record<string, string> = {};
      for (const d of error.details) mapped[d.path] = d.message;
      setErrors(mapped);
    }
    toast.error(isApiError(error) ? error.message : t('errors.network'));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMatch(null);
    const found: Record<string, string> = {};
    if (!v['name']?.trim()) found['name'] = t('form.required');
    if (!v['phone']?.trim()) found['phone'] = t('form.required');
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    const body: Record<string, string> = {};
    for (const k of FIELDS) if (v[k]?.trim()) body[k] = v[k].trim();
    register.mutate(body, { onSuccess: (m) => done(m.id, m.memberNo), onError });
  };

  const field = (
    key: (typeof FIELDS)[number],
    label: string,
    extra: Record<string, unknown> = {},
    area = false,
  ) => (
    <FormField id={`${id}-${key}`} label={label} {...(errors[key] ? { error: errors[key] } : {})}>
      {(p) =>
        area ? (
          <Textarea
            {...p}
            rows={2}
            value={v[key] ?? ''}
            onChange={(e) => put(key, e.target.value)}
          />
        ) : (
          <Input
            {...p}
            {...extra}
            value={v[key] ?? ''}
            onChange={(e) => put(key, e.target.value)}
          />
        )
      }
    </FormField>
  );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <PageHeader title={t('gh.member.registerTitle')} description={t('gh.member.registerHelp')} />
      {match ? (
        <InlineAlert tone="warning">
          <p className="font-medium">{t('gh.member.matchTitle')}</p>
          <div>
            <p>{match.message}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={register.isPending || !match.partyId}
                onClick={() =>
                  register.mutate(
                    { partyId: match.partyId, registeredOn: v['registeredOn'] || null },
                    { onSuccess: (m) => done(m.id, m.memberNo), onError },
                  )
                }
              >
                {t('gh.member.useExisting', { who: match.who })}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setMatch(null)}>
                {t('security.cancel')}
              </Button>
            </div>
          </div>
        </InlineAlert>
      ) : null}
      <form onSubmit={submit} noValidate className="flex flex-col gap-4 rounded-card border p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field('name', t('gh.member.name'), { autoComplete: 'name' })}
          {field('nameBn', t('gh.member.nameBn'))}
          {field('phone', t('gh.member.phone'), {
            type: 'tel',
            inputMode: 'tel',
            autoComplete: 'tel',
          })}
          {field('nid', t('gh.member.nid'), { inputMode: 'numeric' })}
          {field('email', t('gh.member.email'), { type: 'email', autoComplete: 'email' })}
          {field('registeredOn', t('gh.member.registeredOn'), { type: 'date' })}
          <div className="sm:col-span-2">{field('address', t('gh.member.address'), {}, true)}</div>
          <div className="sm:col-span-2">{field('notes', t('gh.member.notes'), {}, true)}</div>
        </div>
        <div className="sticky bottom-0 flex justify-end gap-2 bg-background py-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push('/group-housing/members')}
          >
            {t('security.cancel')}
          </Button>
          {canSell ? (
            <Button
              type="submit"
              variant={fromSale ? 'default' : 'outline'}
              disabled={register.isPending}
              onClick={() => (andSell.current = true)}
            >
              {t('gh.member.registerAndSell')}
            </Button>
          ) : null}
          <Button
            type="submit"
            variant={fromSale && canSell ? 'outline' : 'default'}
            disabled={register.isPending}
            onClick={() => (andSell.current = false)}
          >
            {register.isPending ? t('admin.saving') : t('gh.member.register')}
          </Button>
        </div>
      </form>
    </div>
  );
}
