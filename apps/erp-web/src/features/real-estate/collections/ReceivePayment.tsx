'use client';
// Receive payment (wireframe re-receive-payment.md, Approved; P5-10). The common case in under
// 30 s from the keyboard: type the unit/phone → Enter → the amount (due now, selected) → mode →
// Ctrl+Enter = Save & print. The allocation preview comes from the server (Decimal); a save
// carries one Idempotency-Key per user action, reused when it is retried, so a double click or a
// lost response never makes two receipts. After saving, a success panel replaces the form
// (N or Esc = new collection).
import {
  isApiError,
  newIdempotencyKey,
  useAllocationPreview,
  useCan,
  useCollectionSearch,
  useCreateCollection,
  useDepositAccounts,
  useRecentCollections,
} from '@nexus/api-client';
import {
  type CollectionDetail,
  type CollectionMode,
  type CollectionTarget,
  type CreateCollectionRequest,
  Decimal,
  todayIn,
} from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  Skeleton,
  StatusBadge,
} from '@nexus/ui';
import Link from 'next/link';
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

import { DUE_TYPE_KEYS } from '../booking/ScheduleTable';
import { MODE_KEYS } from '../sale/SalePage';

const MODES: CollectionMode[] = [
  'cash',
  'cheque',
  'pay_order',
  'bank_transfer',
  'mobile_banking',
  'online',
];
const MODE_SHORTCUT: Record<string, CollectionMode> = { c: 'cash', q: 'cheque' };
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

/** "3,99,400.00", "399400", "৩৯৯৪০০" → "399400.00" (null when it isn't an amount). */
export function parseAmount(text: string): string | null {
  const ascii = text
    .replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)))
    .replace(/[,\s৳]/g, '')
    .trim();
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(ascii)) return null;
  const v = new Decimal(ascii);
  return v.gt(0) ? v.toFixed(2) : null;
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function ReceivePayment({ bookingId }: { bookingId: string | null }) {
  const [picked, setPicked] = useState<CollectionTarget | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [done, setDone] = useState<CollectionDetail | null>(null);
  const [round, setRound] = useState(0);
  // Opened from a sale or booking (`?booking=`): it is selected as soon as it is found.
  const preset = useCollectionSearch(bookingId && !dismissed ? bookingId : '');
  const fromLink =
    !dismissed && bookingId
      ? (preset.data?.find((i) => i.bookingId === bookingId && i.canReceive) ?? null)
      : null;
  const target = picked ?? fromLink;
  const pick = (t: CollectionTarget | null) => {
    setPicked(t);
    setDismissed(true);
  };
  const reset = () => {
    setDone(null);
    pick(null);
    setRound((r) => r + 1);
  };
  if (done) return <SuccessPanel receipt={done} onNew={reset} />;
  return (
    <div className="flex flex-col gap-4">
      <SalePicker key={round} target={target} onPick={pick} />
      {target ? (
        <PaymentForm key={target.bookingId} target={target} onSaved={setDone} />
      ) : (
        <RecentReceipts />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- search

function SalePicker({
  target,
  onPick,
}: {
  target: CollectionTarget | null;
  onPick: (t: CollectionTarget | null) => void;
}) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const debounced = useDebounced(q, 200);
  const search = useCollectionSearch(target ? '' : debounced);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const items = search.data ?? [];

  // The search field has the focus on an empty screen (wireframe: "focused").
  useEffect(() => {
    if (!target) inputRef.current?.focus();
  }, [target]);

  if (target)
    return (
      <section
        aria-label={t('re.collection.selected')}
        className="flex flex-wrap items-start justify-between gap-3 rounded-card border bg-card p-4"
      >
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium">
            {target.docNo} · {target.unitCode} {target.projectName} · {target.customerName}
            {target.phone ? ` · ${target.phone}` : ''}
          </p>
          <p className="text-muted-foreground">
            {t('re.collection.overdueLine', {
              amount: new Decimal(target.summary.overdue).toFixed(2),
              count: target.summary.overdueCount,
            })}
            {target.summary.nextDue
              ? ` · ${t('re.collection.nextDueLine', {
                  amount: target.summary.nextDue.amount,
                  date: formatDate(target.summary.nextDue.date, { locale }),
                })}`
              : ''}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onPick(null);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          {t('re.collection.change')}
        </Button>
      </section>
    );

  const pick = (i: CollectionTarget | undefined) => {
    if (i?.canReceive) onPick(i);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((x) => Math.min(x + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((x) => Math.max(x - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[activeIdx] ?? items[0]);
    }
  };
  const showList = debounced.trim().length > 0;
  const busy = search.isFetching && !items.length;
  return (
    <div className="relative flex flex-col gap-1">
      <label htmlFor="collection-search" className="text-sm font-medium">
        {t('re.collection.search')}
      </label>
      <Input
        ref={inputRef}
        id="collection-search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && items[activeIdx] ? `${listId}-${activeIdx}` : undefined}
        autoComplete="off"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActiveIdx(0);
        }}
        onKeyDown={onKey}
      />
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('re.collection.results')}
          className="z-10 flex max-h-80 flex-col overflow-y-auto rounded-card border bg-popover p-1 shadow-md"
        >
          {busy ? (
            <li
              role="option"
              aria-selected={false}
              aria-disabled
              className="p-2 text-sm text-muted-foreground"
            >
              {t('re.collection.searching')}
            </li>
          ) : !items.length ? (
            <li
              role="option"
              aria-selected={false}
              aria-disabled
              className="p-2 text-sm text-muted-foreground"
            >
              {t('re.collection.noResult', { q: debounced.trim() })}
            </li>
          ) : (
            items.map((i, idx) => (
              <li
                key={i.bookingId}
                id={`${listId}-${idx}`}
                role="option"
                aria-selected={idx === activeIdx}
                aria-disabled={!i.canReceive}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(i);
                }}
                onMouseEnter={() => setActiveIdx(idx)}
                className={`flex cursor-pointer flex-col rounded-control px-2 py-1.5 text-sm ${
                  idx === activeIdx ? 'bg-accent' : ''
                } ${i.canReceive ? '' : 'opacity-70'}`}
              >
                <span className="font-medium">
                  {i.unitCode} · {i.customerName} · {i.docNo}
                </span>
                <span className="text-xs text-muted-foreground">
                  {i.projectName}
                  {i.phone ? ` · ${i.phone}` : ''} ·{' '}
                  {i.canReceive
                    ? t('re.collection.outstandingLine', { amount: i.summary.outstanding })
                    : i.reason}
                </span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- the form

type Errors = Partial<
  Record<
    'amount' | 'chequeNo' | 'chequeDate' | 'depositAccountId' | 'referenceNo' | 'receiptDate',
    string
  >
>;

function PaymentForm({
  target,
  onSaved,
}: {
  target: CollectionTarget;
  onSaved: (r: CollectionDetail) => void;
}) {
  const { t, locale } = useI18n();
  const canAllocate = useCan('re.collection.allocate');
  const accounts = useDepositAccounts();
  const create = useCreateCollection();
  const today = todayIn('Asia/Dhaka');
  const startAmount = new Decimal(target.dueNow).gt(0) ? target.dueNow : '';
  const [amountText, setAmountText] = useState(
    startAmount ? formatNumber(startAmount, { locale: 'en' }) : '',
  );
  const [receiptDate, setReceiptDate] = useState(today);
  const [mode, setMode] = useState<CollectionMode>('cash');
  const [depositId, setDepositId] = useState('');
  const [f, setF] = useState({
    bankName: '',
    branch: '',
    chequeNo: '',
    chequeDate: today,
    referenceNo: '',
    provider: 'bKash',
    senderNo: '',
    remarks: '',
  });
  const [manual, setManual] = useState<Record<string, string> | null>(null);
  const [tried, setTried] = useState(false);
  const keyRef = useRef<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const printAfter = useRef(false);

  const amount = parseAmount(amountText);
  const debouncedAmount = useDebounced(amount, 250);
  const preview = useAllocationPreview({
    bookingId: target.bookingId,
    amount: debouncedAmount,
    receiptDate,
  });
  const instrument = mode === 'cheque' || mode === 'pay_order';
  const list = (accounts.data ?? []).filter((a) =>
    mode === 'cash' ? a.kind === 'cash' : a.kind === 'bank',
  );
  const deposit = list.some((a) => a.id === depositId) ? depositId : (list[0]?.id ?? '');

  // Focus the amount, selected, when the sale is picked (wireframe step 2).
  useEffect(() => {
    amountRef.current?.focus();
    amountRef.current?.select();
  }, []);

  // A changed request is a new user action: a new Idempotency-Key next time.
  const touch = () => {
    keyRef.current = null;
  };

  const errors: Errors = {
    ...(!amount ? { amount: t('re.collection.amountInvalid') } : {}),
    ...(receiptDate > today ? { receiptDate: t('re.collection.futureDate') } : {}),
    ...(instrument && !f.chequeNo.trim() ? { chequeNo: t('re.applicant.required') } : {}),
    ...(instrument && !f.chequeDate ? { chequeDate: t('re.applicant.required') } : {}),
    ...(!instrument && !deposit ? { depositAccountId: t('re.applicant.required') } : {}),
    ...(mode === 'mobile_banking' && !f.referenceNo.trim()
      ? { referenceNo: t('re.applicant.required') }
      : {}),
  };
  const show = (k: keyof Errors) => (tried ? errors[k] : undefined);
  const manualLines = manual
    ? Object.entries(manual)
        .map(([scheduleId, v]) => ({ scheduleId, amount: parseAmount(v) }))
        .filter((l): l is { scheduleId: string; amount: string } => !!l.amount)
    : null;

  const save = (print: boolean) => {
    setTried(true);
    if (Object.keys(errors).length || create.isPending) return;
    printAfter.current = print;
    keyRef.current ??= newIdempotencyKey();
    const body: CreateCollectionRequest = {
      bookingId: target.bookingId,
      amount: amount!,
      receiptDate,
      mode,
      locale,
      ...(instrument
        ? {
            chequeNo: f.chequeNo.trim(),
            chequeDate: f.chequeDate,
            bankName: f.bankName.trim() || null,
            branch: f.branch.trim() || null,
          }
        : { depositAccountId: deposit }),
      ...(mode === 'bank_transfer' || mode === 'online'
        ? { referenceNo: f.referenceNo.trim() || null }
        : {}),
      ...(mode === 'mobile_banking'
        ? {
            referenceNo: f.referenceNo.trim(),
            provider: f.provider,
            senderNo: f.senderNo.trim() || null,
          }
        : {}),
      ...(f.remarks.trim() ? { remarks: f.remarks.trim() } : {}),
      ...(manualLines ? { allocations: manualLines } : {}),
    };
    create.mutate(
      { body, key: keyRef.current },
      {
        onSuccess: (r) => {
          keyRef.current = null;
          if (printAfter.current) openReceipt(r.id, locale);
          onSaved(r);
        },
      },
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save(true);
  };
  // Ctrl+Enter anywhere in the form = Save & print.
  const formRef = useRef<HTMLFormElement>(null);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
      if (!formRef.current?.contains(document.activeElement)) return;
      e.preventDefault();
      saveRef.current(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const onModeKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    const m = MODE_SHORTCUT[e.key.toLowerCase()];
    if (!m || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    setMode(m);
    touch();
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>(`input[name="mode"][value="${m}"]`)?.focus(),
    );
  };
  const field = (
    key: keyof typeof f,
    label: MessageKey,
    extra: { inputMode?: 'numeric' | 'tel'; type?: string; error?: keyof Errors } = {},
  ) => (
    <FormField label={t(label)} error={extra.error ? show(extra.error) : undefined}>
      {(p) => (
        <Input
          {...p}
          type={extra.type ?? 'text'}
          inputMode={extra.inputMode}
          value={f[key]}
          onChange={(e) => {
            touch();
            setF((x) => ({ ...x, [key]: e.target.value }));
          }}
        />
      )}
    </FormField>
  );
  const saveError = create.error;
  const networkError = saveError && !isApiError(saveError);
  const allErrors = tried ? Object.values(errors) : [];

  return (
    <form
      noValidate
      ref={formRef}
      onSubmit={submit}
      aria-busy={create.isPending}
      className="grid gap-4 lg:grid-cols-[1fr_24rem]"
    >
      <fieldset
        disabled={create.isPending}
        className="flex min-w-0 flex-col gap-3 rounded-card border p-4"
      >
        <legend className="px-1 text-sm font-semibold">{t('re.collection.payment')}</legend>
        {new Decimal(target.dueNow).isZero() ? (
          <InlineAlert tone="info">
            {t('re.collection.nothingDue', {
              no: target.docNo,
              date: target.summary.nextDue
                ? formatDate(target.summary.nextDue.date, { locale })
                : '—',
            })}
          </InlineAlert>
        ) : null}
        <FormField
          label={t('re.collection.amount')}
          error={show('amount')}
          hint={
            preview.data
              ? locale === 'bn'
                ? preview.data.amountInWords.bn
                : preview.data.amountInWords.en
              : undefined
          }
        >
          {(p) => (
            <Input
              {...p}
              ref={amountRef}
              inputMode="decimal"
              className="text-end text-lg tabular-nums"
              value={amountText}
              onChange={(e) => {
                touch();
                setAmountText(e.target.value);
              }}
              onBlur={() => {
                const v = parseAmount(amountText);
                if (v) setAmountText(formatNumber(v, { locale: 'en' }));
              }}
            />
          )}
        </FormField>
        <FormField label={t('re.collection.date')} error={show('receiptDate')}>
          {(p) => (
            <Input
              {...p}
              type="date"
              max={today}
              value={receiptDate}
              onChange={(e) => {
                touch();
                setReceiptDate(e.target.value || today);
              }}
            />
          )}
        </FormField>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{t('re.collection.mode')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {MODES.map((m) => (
              <label key={m} className="flex items-center gap-1.5 text-sm">
                <input
                  type="radio"
                  name="mode"
                  value={m}
                  checked={mode === m}
                  onKeyDown={onModeKey}
                  onChange={() => {
                    touch();
                    setMode(m);
                  }}
                />
                {t(MODE_KEYS[m]!)}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('re.collection.modeKeys')}</p>
        </fieldset>
        {instrument ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {field('bankName', 're.collection.bank')}
            {field('branch', 're.collection.branch')}
            {field(
              'chequeNo',
              mode === 'cheque' ? 're.collection.chequeNo' : 're.collection.payOrderNo',
              { error: 'chequeNo' },
            )}
            {field('chequeDate', 're.collection.chequeDate', { type: 'date', error: 'chequeDate' })}
            {f.chequeDate > receiptDate ? (
              <p role="status" className="text-sm text-warning sm:col-span-2">
                {t('re.collection.pdcNote', { date: formatDate(f.chequeDate, { locale }) })}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {t('re.collection.toChequesInHand')}
            </p>
          </div>
        ) : (
          <FormField label={t('re.collection.depositTo')} error={show('depositAccountId')}>
            {(p) => (
              <NativeSelect
                {...p}
                value={deposit}
                disabled={accounts.isPending}
                onChange={(e) => {
                  touch();
                  setDepositId(e.target.value);
                }}
              >
                {!list.length ? <option value="">{t('re.collection.noAccounts')}</option> : null}
                {list.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        )}
        {mode === 'bank_transfer' || mode === 'online'
          ? field('referenceNo', 're.collection.reference')
          : null}
        {mode === 'mobile_banking' ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label={t('re.collection.provider')}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={f.provider}
                  onChange={(e) => setF((x) => ({ ...x, provider: e.target.value }))}
                >
                  {['bKash', 'Nagad', 'Rocket', 'Upay'].map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            {field('referenceNo', 're.collection.transactionId', { error: 'referenceNo' })}
            {field('senderNo', 're.collection.senderNo', { inputMode: 'tel' })}
          </div>
        ) : null}
        <p className="text-sm">
          {t('re.collection.payer')}: <span className="font-medium">{target.customerName}</span>
        </p>
        {field('remarks', 're.collection.remarks')}
        {allErrors.length ? (
          <InlineAlert tone="danger">
            <p className="font-medium">{t('re.collection.fixFirst')}</p>
            <ul className="list-inside list-disc">
              {allErrors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </InlineAlert>
        ) : null}
        {saveError ? (
          <InlineAlert tone="danger">
            {networkError
              ? t('re.collection.retrySafe')
              : isApiError(saveError)
                ? saveError.message
                : ''}
          </InlineAlert>
        ) : null}
        <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t bg-background p-3 sm:static sm:m-0 sm:border-0 sm:p-0">
          <Button
            type="button"
            variant="outline"
            disabled={create.isPending}
            onClick={() => save(false)}
          >
            {t('re.collection.save')}
          </Button>
          <Button type="submit" disabled={create.isPending} aria-keyshortcuts="Control+Enter">
            {create.isPending ? t('re.wizard.saving') : t('re.collection.savePrint')}
          </Button>
        </div>
      </fieldset>

      <AllocationPanel
        preview={preview}
        manual={manual}
        canAllocate={canAllocate}
        amount={amount}
        onManual={(m) => {
          touch();
          setManual(m);
        }}
      />
    </form>
  );
}

function AllocationPanel({
  preview,
  manual,
  canAllocate,
  amount,
  onManual,
}: {
  preview: ReturnType<typeof useAllocationPreview>;
  manual: Record<string, string> | null;
  canAllocate: boolean;
  amount: string | null;
  onManual: (m: Record<string, string> | null) => void;
}) {
  const { t, locale } = useI18n();
  const p = preview.data;
  const label = (l: {
    dueType: keyof typeof DUE_TYPE_KEYS;
    partNo: number;
    partCount: number;
    label: string | null;
  }) =>
    l.partCount > 1
      ? t('re.due.partOf', { name: t(DUE_TYPE_KEYS[l.dueType]), n: l.partNo, of: l.partCount })
      : l.label || t(DUE_TYPE_KEYS[l.dueType]);
  const manualTotal = manual
    ? Object.values(manual).reduce((s, v) => s.plus(parseAmount(v) ?? '0'), new Decimal(0))
    : null;
  return (
    <section
      aria-labelledby="allocation-h"
      aria-live="polite"
      className="flex h-fit flex-col gap-2 rounded-card border bg-card p-4 text-sm"
    >
      <h2 id="allocation-h" className="font-semibold">
        {t('re.collection.allocationPreview')}
      </h2>
      {!amount ? (
        <p className="text-muted-foreground">{t('re.collection.enterAmount')}</p>
      ) : !p ? (
        <Skeleton className="h-24 w-full" />
      ) : manual ? (
        <div className="flex flex-col gap-2">
          <table className="w-full">
            <caption className="sr-only">{t('re.collection.manual')}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="text-start font-medium">
                  {t('re.schedule.due')}
                </th>
                <th scope="col" className="text-end font-medium">
                  {t('re.collection.left')}
                </th>
                <th scope="col" className="text-end font-medium">
                  {t('re.collection.allocate')}
                </th>
              </tr>
            </thead>
            <tbody>
              {p.openDues.map((d) => (
                <tr key={d.id} className="border-t">
                  <td className="py-1">
                    {label(d)}
                    {d.dueDate ? ` (${formatDate(d.dueDate, { locale })})` : ''}
                  </td>
                  <td className="py-1 text-end tabular-nums">
                    <MoneyText amount={d.left} locale={locale} />
                  </td>
                  <td className="py-1 ps-2">
                    <Input
                      inputMode="decimal"
                      className="h-8 text-end"
                      aria-label={t('re.collection.allocateTo', { due: label(d) })}
                      value={manual[d.id] ?? ''}
                      onChange={(e) => onManual({ ...manual, [d.id]: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p role="status" className="tabular-nums">
            {t('re.collection.remaining', {
              amount: new Decimal(amount).minus(manualTotal!).toFixed(2),
            })}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => onManual(null)}>
            {t('re.collection.resetAuto')}
          </Button>
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {p.lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-2">
                <span>
                  {label(l)}
                  {l.dueDate ? ` (${formatDate(l.dueDate, { locale })})` : ''}
                </span>
                <span className="tabular-nums">
                  <MoneyText amount={l.amount} locale={locale} />{' '}
                  {l.full ? (
                    <span className="text-success">✓ {t('re.collection.full')}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-1 border-t pt-2">
            <div className="flex justify-between">
              <dt>{t('re.collection.allocated')}</dt>
              <dd className="tabular-nums">
                <MoneyText amount={p.allocated} locale={locale} />
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>{t('re.collection.advance')}</dt>
              <dd className="tabular-nums">
                <MoneyText amount={p.advance} locale={locale} />
              </dd>
            </div>
          </dl>
          {canAllocate ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onManual(Object.fromEntries(p.lines.map((l) => [l.id, l.amount])))}
            >
              {t('re.collection.allocateManually')}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The money receipt's print preview (EN/BN, office + customer copy) in a new tab. */
export function openReceipt(id: string, locale: 'en' | 'bn') {
  window.open(
    `/api/v1/print/money_receipt/real_estate.collection/${id}/preview?locale=${locale}`,
    '_blank',
    'noopener',
  );
}

// ---------------------------------------------------------------- after saving

function SuccessPanel({ receipt, onNew }: { receipt: CollectionDetail; onNew: () => void }) {
  const { t, locale } = useI18n();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      if (e.key === 'Escape' || e.key.toLowerCase() === 'n') {
        e.preventDefault();
        onNew();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onNew]);
  return (
    <section
      aria-labelledby="receipt-saved"
      className="flex flex-col gap-3 rounded-card border border-success bg-card p-5"
    >
      <h2
        id="receipt-saved"
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold outline-none"
      >
        ✓ {t('re.collection.saved', { no: receipt.docNo })}
      </h2>
      <p>
        <MoneyText amount={receipt.amount} locale={locale} /> · {t(MODE_KEYS[receipt.mode]!)} ·{' '}
        {receipt.sale?.docNo ?? receipt.booking.docNo} · {receipt.unitCode} · {receipt.payerName}
      </p>
      <p className="text-sm text-muted-foreground">
        {new Decimal(receipt.overdueAfter).isZero()
          ? t('re.collection.overdueCleared')
          : t('re.collection.stillOverdue', { amount: receipt.overdueAfter })}{' '}
        {receipt.nextDue
          ? t('re.collection.nextDueLine', {
              amount: receipt.nextDue.amount,
              date: formatDate(receipt.nextDue.date, { locale }),
            })
          : ''}
      </p>
      {new Decimal(receipt.advance).gt(0) ? (
        <p className="text-sm">{t('re.collection.heldAdvance', { amount: receipt.advance })}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => openReceipt(receipt.id, locale)}>
          {t('re.collection.printReceipt')}
        </Button>
        {receipt.sale ? (
          <Button asChild variant="outline">
            <Link href={`/real-estate/sales/${receipt.sale.id}?tab=collections`}>
              {t('re.collection.viewSale')}
            </Link>
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={onNew} aria-keyshortcuts="N">
          {t('re.collection.new')}
        </Button>
      </div>
    </section>
  );
}

function RecentReceipts() {
  const { t, locale } = useI18n();
  const recent = useRecentCollections();
  const items = recent.data ?? [];
  if (!items.length) return null;
  return (
    <section aria-labelledby="recent-h" className="flex flex-col gap-2">
      <h2 id="recent-h" className="text-sm font-semibold">
        {t('re.collection.recent')}
      </h2>
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((c) => (
          <li
            key={c.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-control border px-3 py-1.5"
          >
            <Link
              href={`/real-estate/collections/${c.id}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {c.docNo}
            </Link>
            <span>
              {c.unitCode} · {c.payerName}
            </span>
            <MoneyText amount={c.amount} locale={locale} />
            <StatusBadge tone="info">{t(MODE_KEYS[c.mode]!)}</StatusBadge>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => openReceipt(c.id, locale)}
            >
              {t('re.collection.reprint')}
              <span className="sr-only"> {c.docNo}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
