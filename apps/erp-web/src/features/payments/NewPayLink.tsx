'use client';
// New payment link (P8-04; reports-bd-payments.md C "Flow" 1), menu Online payments ▸ New
// payment link (also from Sale 360°). Wizard-light form (14 §4): find the sale or booking (unit,
// number, customer, phone), choose what the link asks for — what is due when the customer pays,
// or a fixed amount — how long it stays valid, and whether to SMS it to the customer. The link is
// shown once (only its hash is kept) with a copy button.
import { isApiError, useCan, useCollectionSearch, useCreatePayLink } from '@nexus/api-client';
import type { CollectionTarget, PayLinkCreated } from '@nexus/contracts';
import { formatDateTime } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  PageHeader,
  toast,
} from '@nexus/ui';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { RequirePermission } from '../admin/common';

export function NewPayLink() {
  return (
    <RequirePermission permission="menu.pay.new_link">
      <NewPayLinkBody />
    </RequirePermission>
  );
}

function NewPayLinkBody() {
  const { t } = useI18n();
  const canSend = useCan('pay.link.send');
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [target, setTarget] = useState<CollectionTarget | null>(null);
  const [made, setMade] = useState<PayLinkCreated | null>(null);
  if (!canSend)
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState title={t('pay.link.noAccess')} headingLevel={1} />
      </div>
    );
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader title={t('pay.link.title')} description={t('pay.link.description')} />
      {made ? (
        <Made
          made={made}
          onAnother={() => {
            setMade(null);
            setTarget(null);
          }}
        />
      ) : target ? (
        <LinkForm target={target} onBack={() => setTarget(null)} onMade={setMade} />
      ) : (
        <Find q={q} setQ={setQ} onPick={setTarget} />
      )}
    </div>
  );
}

function Find({
  q,
  setQ,
  onPick,
}: {
  q: string;
  setQ: (v: string) => void;
  onPick: (t: CollectionTarget) => void;
}) {
  const { t, locale } = useI18n();
  const found = useCollectionSearch(q);
  return (
    <section aria-labelledby="pay-find-h" className="flex flex-col gap-3">
      <h2 id="pay-find-h" className="text-lg font-semibold">
        {t('pay.link.findTitle')}
      </h2>
      <FormField label={t('pay.link.find')} hint={t('pay.link.findHint')}>
        {(p) => <Input {...p} type="search" value={q} onChange={(e) => setQ(e.target.value)} />}
      </FormField>
      {found.isFetching ? (
        <p className="text-sm text-muted-foreground">{t('pay.link.searching')}</p>
      ) : null}
      {found.data && !found.data.length ? (
        <p className="text-sm text-muted-foreground">{t('pay.link.noMatch')}</p>
      ) : null}
      <ul className="flex flex-col gap-2" aria-label={t('pay.link.results')}>
        {(found.data ?? []).map((r) => (
          <li key={r.bookingId}>
            <button
              type="button"
              disabled={!r.canReceive}
              onClick={() => onPick(r)}
              className="flex w-full flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-start hover:bg-muted/50 focus-visible:outline-2 disabled:opacity-60"
            >
              <span>
                <span className="font-medium">{r.docNo}</span> · {r.unitCode} · {r.projectName}
                <span className="block text-sm text-muted-foreground">
                  {r.customerName}
                  {r.reason ? ` · ${r.reason}` : ''}
                </span>
              </span>
              <span className="text-sm">
                {t('pay.link.dueNow')}: <MoneyText amount={r.dueNow} locale={locale} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LinkForm({
  target,
  onBack,
  onMade,
}: {
  target: CollectionTarget;
  onBack: () => void;
  onMade: (m: PayLinkCreated) => void;
}) {
  const { t, locale } = useI18n();
  const create = useCreatePayLink();
  const [kind, setKind] = useState<'due_now' | 'fixed'>('due_now');
  const [amount, setAmount] = useState('');
  const [days, setDays] = useState('');
  const [send, setSend] = useState(!!target.phone);
  const [lang, setLang] = useState<'en' | 'bn'>(locale === 'bn' ? 'bn' : 'en');
  const [problem, setProblem] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        setAmountError(null);
        if (kind === 'fixed' && !/^\d+(\.\d{1,2})?$/.test(amount.trim())) {
          setAmountError(t('pay.link.amountInvalid'));
          return;
        }
        void create
          .mutateAsync({
            bookingId: target.bookingId,
            amountKind: kind,
            ...(kind === 'fixed' ? { amount: amount.trim() } : {}),
            ...(days ? { validDays: Number(days) } : {}),
            send,
            locale: lang,
          })
          .then((m) => {
            toast.success(t('pay.link.made'));
            onMade(m);
          })
          .catch((err: unknown) => {
            const msg = isApiError(err) ? err.message : t('errors.network');
            if (isApiError(err) && err.details?.some((d) => d.path === 'amount'))
              setAmountError(msg);
            else setProblem(msg);
          });
      }}
    >
      <div className="rounded-card border p-3">
        <p className="font-medium">
          {target.docNo} · {target.unitCode} · {target.projectName}
        </p>
        <p className="text-sm text-muted-foreground">
          {target.customerName}
          {target.phone ? ` · ${target.phone}` : ''}
        </p>
        <p className="text-sm">
          {t('pay.link.dueNow')}: <MoneyText amount={target.dueNow} locale={locale} />
        </p>
        <Button type="button" variant="link" className="px-0" onClick={onBack}>
          {t('pay.link.change')}
        </Button>
      </div>
      {problem ? <InlineAlert>{problem}</InlineAlert> : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t('pay.link.asks')}</legend>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="radio"
            name="kind"
            className="size-4"
            checked={kind === 'due_now'}
            onChange={() => setKind('due_now')}
          />
          {t('pay.link.dueNowOption')}
        </label>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="radio"
            name="kind"
            className="size-4"
            checked={kind === 'fixed'}
            onChange={() => setKind('fixed')}
          />
          {t('pay.link.fixedOption')}
        </label>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        {kind === 'fixed' ? (
          <FormField
            label={t('pay.link.amount')}
            hint={t('pay.link.amountHint')}
            {...(amountError ? { error: amountError } : {})}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </FormField>
        ) : null}
        <FormField label={t('pay.link.days')} hint={t('pay.link.daysHint')}>
          {(p) => (
            <Input
              {...p}
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          )}
        </FormField>
      </div>
      <label className="flex min-h-8 items-center gap-2 text-sm">
        <Checkbox
          checked={send}
          disabled={!target.phone}
          onCheckedChange={(v) => setSend(v === true)}
        />
        {target.phone ? t('pay.link.send', { phone: target.phone }) : t('pay.link.noPhone')}
      </label>
      {send ? (
        <FormField label={t('pay.link.language')} className="w-48">
          {(p) => (
            <NativeSelect
              {...p}
              value={lang}
              onChange={(e) => setLang(e.target.value === 'bn' ? 'bn' : 'en')}
            >
              <option value="en">English</option>
              <option value="bn">বাংলা</option>
            </NativeSelect>
          )}
        </FormField>
      ) : null}
      <Button type="submit" className="self-start" disabled={create.isPending}>
        {t('pay.link.create')}
      </Button>
    </form>
  );
}

function Made({ made, onAnother }: { made: PayLinkCreated; onAnother: () => void }) {
  const { t, locale } = useI18n();
  return (
    <section aria-labelledby="pay-made-h" className="flex flex-col gap-3 rounded-card border p-4">
      <h2 id="pay-made-h" className="text-lg font-semibold">
        {t('pay.link.madeTitle')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('pay.link.onceHint')}</p>
      <FormField label={t('pay.link.url')}>
        {(p) => <Input {...p} readOnly value={made.url} onFocus={(e) => e.target.select()} />}
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={() =>
            void navigator.clipboard
              .writeText(made.url)
              .then(() => toast.success(t('pay.link.copied')))
              .catch(() => toast.error(t('pay.link.copyFailed')))
          }
        >
          {t('pay.link.copy')}
        </Button>
        <Button type="button" variant="outline" onClick={onAnother}>
          {t('pay.link.another')}
        </Button>
      </div>
      <dl className="grid gap-1 text-sm">
        <div>
          <dt className="inline text-muted-foreground">{t('pay.link.validUntil')}: </dt>
          <dd className="inline">{formatDateTime(made.expiresAt, { locale })}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{t('pay.link.amountNow')}: </dt>
          <dd className="inline">
            {made.amountNow ? (
              <MoneyText amount={made.amountNow} locale={locale} />
            ) : (
              t('pay.link.nothingNow')
            )}
          </dd>
        </div>
        {made.sentTo ? (
          <div>
            <dt className="inline text-muted-foreground">{t('pay.link.sentTo')}: </dt>
            <dd className="inline">{made.sentTo}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}
