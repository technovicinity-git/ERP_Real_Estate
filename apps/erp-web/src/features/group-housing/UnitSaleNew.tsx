'use client';
// Sell land units (P5b-04, wireframe gh-land-and-units §3): one step — the land, its available
// units, the member (picked, or just registered: "Register and sell units" lands here with the
// member chosen), the price per unit (the land's by default) and, optionally, the member's Group
// on this land. Confirming posts the sale to the company books and opens the sale page.
import {
  isApiError,
  useCreateUnitSale,
  useLandUnits,
  useLookupSearch,
  useRecord,
  useUnitSaleOptions,
} from '@nexus/api-client';
import { Decimal, todayIn } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  LookupInput,
  MoneyText,
  NativeSelect,
  PageHeader,
  Skeleton,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useState } from 'react';

import { useFormLabels } from '../metadata/labels';

const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/;

export function UnitSaleNew() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const options = useUnitSaleOptions();
  const search = useLookupSearch();
  const formLabels = useFormLabels();
  const create = useCreateUnitSale();
  const today = todayIn('Asia/Dhaka');
  const [landId, setLandId] = useState(params.get('landId') ?? '');
  const [picked, setPicked] = useState<string[]>([]);
  const [memberId, setMemberId] = useState<string | null>(params.get('memberId'));
  const [groupId, setGroupId] = useState<string | null>(null);
  const [saleDate, setSaleDate] = useState(today);
  const [price, setPrice] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const units = useLandUnits(landId || null);
  const member = useRecord('group_housing.member', memberId);
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const memberTitle = member.data
    ? `${text(member.data.data['member_no'])} · ${
        member.data.titles['party_id']?.[text(member.data.data['party_id'])] ?? ''
      }`
    : null;

  if (options.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (options.error)
    return (
      <EmptyState
        headingLevel={1}
        title={t('state.error.title')}
        description={isApiError(options.error) ? options.error.message : t('errors.network')}
        action={
          <Button type="button" variant="outline" onClick={() => void options.refetch()}>
            {t('state.error.retry')}
          </Button>
        }
      />
    );

  const lands = options.data.lands;
  const land = lands.find((l) => l.id === landId) ?? null;
  const available = (units.data?.units ?? []).filter(
    (u) => u.ownerType === 'company' && u.status === 'available',
  );
  const unitPrice = price.trim() || land?.unitPrice || '';
  const total =
    AMOUNT.test(unitPrice) && picked.length
      ? new Decimal(unitPrice).times(picked.length).toFixed(2)
      : null;
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!landId) found['landId'] = t('form.required');
    if (!picked.length) found['unitIds'] = t('gh.sale.pickUnits');
    if (!memberId) found['memberId'] = t('form.required');
    if (!AMOUNT.test(unitPrice)) found['unitPrice'] = t('gh.sale.priceNeeded');
    setErrors(found);
    if (Object.keys(found).length) return;
    create.mutate(
      {
        landId,
        unitIds: picked,
        memberId: memberId!,
        saleDate,
        unitPrice,
        ...(groupId ? { groupId } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      {
        onSuccess: (sale) => {
          toast.success(t('gh.sale.created', { no: sale.docNo }));
          router.push(`/group-housing/unit-sales/${sale.id}`);
        },
        onError: (error) => {
          if (isApiError(error) && error.details?.length) {
            const mapped: Record<string, string> = {};
            for (const d of error.details) mapped[d.path] = d.message;
            setErrors(mapped);
          }
        },
      },
    );
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/unit-sales"
            label={t('gh.sale.list')}
            linkComponent={Link}
          />
        }
        title={t('gh.sale.newTitle')}
        description={t('gh.sale.newHelp')}
      />
      {lands.length === 0 ? <InlineAlert tone="info">{t('gh.sale.noLands')}</InlineAlert> : null}
      <form onSubmit={submit} noValidate className="flex flex-col gap-4 rounded-card border p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label={t('gh.sale.land')} error={errors['landId']}>
            {(p) => (
              <NativeSelect
                {...p}
                value={landId}
                onChange={(e) => {
                  setLandId(e.target.value);
                  setPicked([]);
                  setGroupId(null);
                  setErrors({});
                }}
              >
                <option value="">{t('gh.sale.chooseLand')}</option>
                {lands.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.docNo} · {l.name} ({l.companyUnits - l.unitsSold - l.unitsReserved}{' '}
                    {t('gh.sale.free')})
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField
            label={t('gh.sale.member')}
            error={errors['memberId']}
            hint={t('gh.sale.memberHint')}
          >
            {(p) => (
              <LookupInput
                id={p.id}
                describedBy={p['aria-describedby']}
                value={memberId}
                title={memberTitle}
                search={(q) => search('group_housing.member', q)}
                onChange={(id) => setMemberId(id)}
                labels={formLabels}
                invalid={Boolean(errors['memberId'])}
              />
            )}
          </FormField>
          <div className="sm:col-span-2">
            <Button asChild variant="link" size="sm" className="px-0">
              <Link href="/group-housing/members/new?sell=1">{t('gh.sale.registerNew')}</Link>
            </Button>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t('gh.sale.units')}</legend>
          {!landId ? (
            <p className="text-sm text-muted-foreground">{t('gh.sale.landFirst')}</p>
          ) : units.isPending ? (
            <Skeleton className="h-16 w-full" />
          ) : available.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('gh.sale.noneFree')}</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {available.map((u) => {
                  const on = picked.includes(u.id);
                  return (
                    <Button
                      key={u.id}
                      type="button"
                      size="sm"
                      variant={on ? 'default' : 'outline'}
                      aria-pressed={on}
                      onClick={() => toggle(u.id)}
                    >
                      {u.code}
                    </Button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {t('gh.units.selected', { count: picked.length })}
              </p>
            </>
          )}
          {errors['unitIds'] ? (
            <p className="text-sm text-destructive" role="alert">
              {errors['unitIds']}
            </p>
          ) : null}
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <FormField label={t('gh.sale.saleDate')} error={errors['saleDate']}>
            {(p) => (
              <Input
                {...p}
                type="date"
                max={today}
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value || today)}
              />
            )}
          </FormField>
          <FormField
            label={t('gh.sale.unitPrice')}
            error={errors['unitPrice']}
            hint={land?.unitPrice ? t('gh.sale.landPrice', { price: land.unitPrice }) : undefined}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                placeholder={land?.unitPrice ?? ''}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            )}
          </FormField>
          <div className="flex flex-col justify-end gap-1 rounded-card bg-muted/40 p-3">
            <span className="text-xs text-muted-foreground">{t('gh.sale.price')}</span>
            <span className="text-lg font-semibold tabular-nums">
              {total ? <MoneyText amount={total} locale={locale} /> : '—'}
            </span>
          </div>
          <div className="sm:col-span-3">
            <GroupChoice landId={landId} value={groupId} onChange={setGroupId} />
          </div>
          <div className="sm:col-span-3">
            <FormField label={t('gh.member.notes')}>
              {(p) => (
                <Textarea
                  {...p}
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              )}
            </FormField>
          </div>
        </div>
        {create.error && !(isApiError(create.error) && create.error.details?.length) ? (
          <InlineAlert tone="danger">
            {isApiError(create.error) ? create.error.message : t('errors.network')}
          </InlineAlert>
        ) : null}
        <p className="text-sm text-muted-foreground">{t('gh.sale.postingNote')}</p>
        <div className="sticky bottom-0 flex justify-end gap-2 bg-background py-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push('/group-housing/unit-sales')}
          >
            {t('security.cancel')}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? t('admin.saving') : t('gh.sale.confirm')}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** The member may join an open Group of this land in the same step. */
function GroupChoice({
  landId,
  value,
  onChange,
}: {
  landId: string;
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const search = useLookupSearch();
  const formLabels = useFormLabels();
  if (!landId) return null;
  return (
    <FormField label={t('gh.sale.group')} hint={t('gh.sale.groupHint')}>
      {(p) => (
        <LookupInput
          id={p.id}
          describedBy={p['aria-describedby']}
          value={value}
          title={null}
          search={(q) => search('group_housing.group', q)}
          onChange={onChange}
          labels={formLabels}
        />
      )}
    </FormField>
  );
}
