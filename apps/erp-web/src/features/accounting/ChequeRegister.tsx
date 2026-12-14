'use client';
// Cheque register (08-MODULES/accounting.md §1, P4-04; list pattern 14 §4): received and issued
// cheques with their status (pending, cleared, bounced, cancelled) and post-dated cheques
// (PDC). Receive a customer's cheque (it goes to "cheques in hand"), issue one from a cheque
// book (next leaf), record a spoiled leaf, and clear / bounce / cancel a pending cheque — each
// action posts its voucher through the accounting service. Filters live in the URL-free local
// state; the server filters (direction, status, PDC, bank, search).
import {
  type ChequeAction,
  isApiError,
  useAccountPicker,
  useBankAccounts,
  useCan,
  useChequeAction,
  useCheques,
  useLookupSearch,
} from '@nexus/api-client';
import {
  type Cheque,
  type ChequeListQuery,
  Decimal,
  todayIn,
  toMoneyString,
} from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  Checkbox,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  type FormFieldControlProps,
  Input,
  LookupInput,
  MoneyText,
  NativeSelect,
  PageHeader,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@nexus/ui';
import { type ComponentProps, type FormEvent, type ReactNode, useId, useState } from 'react';

import { QueryState } from '../admin/common';
import { useFormLabels } from '../metadata/labels';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
const STATUS_TONE = {
  pending: 'outline',
  cleared: 'default',
  bounced: 'destructive',
  cancelled: 'secondary',
} as const;

type Dialogs =
  | { kind: 'receive' }
  | { kind: 'issue' }
  | { kind: 'spoil' }
  | { kind: 'clear' | 'bounce' | 'cancel'; cheque: Cheque }
  | null;

const sum = (items: readonly Cheque[]) =>
  toMoneyString(items.reduce((s, c) => s.plus(c.amount), new Decimal(0)));

export function ChequeRegister() {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<ChequeListQuery>({ status: 'pending' });
  const [q, setQ] = useState('');
  const cheques = useCheques({ ...filter, ...(q.trim() ? { q: q.trim() } : {}) });
  const banks = useBankAccounts();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canCreate = useCan('acc.cheque.create');
  const canClear = useCan('acc.cheque.clear');
  const canBounce = useCan('acc.cheque.bounce');
  const canCancel = useCan('acc.cheque.cancel');
  const items = cheques.data ?? [];
  const pending = items.filter((c) => c.status === 'pending');
  const pdc = pending.filter((c) => c.pdc);
  const set = (patch: Partial<ChequeListQuery>) =>
    setFilter((f) => {
      const next: Record<string, unknown> = { ...f, ...patch };
      for (const k of Object.keys(next))
        if (next[k] === undefined || next[k] === '') delete next[k];
      return next;
    });

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageHeader
        title={t('acc.cheques.title')}
        description={t('acc.cheques.description')}
        actions={
          <div className="flex flex-wrap gap-2">
            {canCancel ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'spoil' })}>
                {t('acc.cheques.spoil')}
              </Button>
            ) : null}
            {canCreate ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'issue' })}>
                  {t('acc.cheques.issue')}
                </Button>
                <Button size="sm" onClick={() => setDialog({ kind: 'receive' })}>
                  {t('acc.cheques.receive')}
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          label={t('acc.cheques.pendingReceived')}
          value={
            <MoneyText
              amount={sum(pending.filter((c) => c.direction === 'received'))}
              locale={locale}
            />
          }
          loading={cheques.isPending}
          loadingLabel={t('state.loading')}
        />
        <StatCard
          label={t('acc.cheques.pendingIssued')}
          value={
            <MoneyText
              amount={sum(pending.filter((c) => c.direction === 'issued'))}
              locale={locale}
            />
          }
          loading={cheques.isPending}
          loadingLabel={t('state.loading')}
        />
        <StatCard
          label={t('acc.cheques.pdcCount', { count: pdc.length })}
          value={<MoneyText amount={sum(pdc)} locale={locale} />}
          loading={cheques.isPending}
          loadingLabel={t('state.loading')}
        />
      </div>

      <div
        role="search"
        aria-label={t('acc.cheques.filters')}
        className="flex flex-wrap items-end gap-3 rounded-card border p-3"
      >
        <FormField label={t('acc.cheques.direction')} className="w-40">
          {(p) => (
            <NativeSelect
              {...p}
              value={filter.direction ?? ''}
              onChange={(e) =>
                set({ direction: (e.target.value || undefined) as ChequeListQuery['direction'] })
              }
            >
              <option value="">{t('acc.cheques.all')}</option>
              <option value="received">{t('acc.cheques.dir.received')}</option>
              <option value="issued">{t('acc.cheques.dir.issued')}</option>
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('acc.cheques.status')} className="w-40">
          {(p) => (
            <NativeSelect
              {...p}
              value={filter.status ?? ''}
              onChange={(e) =>
                set({ status: (e.target.value || undefined) as ChequeListQuery['status'] })
              }
            >
              <option value="">{t('acc.cheques.all')}</option>
              {(['pending', 'cleared', 'bounced', 'cancelled'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`acc.cheques.st.${s}`)}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('acc.cheques.bank')} className="w-56">
          {(p) => (
            <NativeSelect
              {...p}
              value={filter.bankAccountId ?? ''}
              onChange={(e) => set({ bankAccountId: e.target.value || undefined })}
            >
              <option value="">{t('acc.cheques.allBanks')}</option>
              {(banks.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bankName} {b.accountNo ?? ''}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('acc.cheques.search')} className="min-w-48 flex-1">
          {(p) => (
            <Input
              {...p}
              type="search"
              value={q}
              placeholder={t('acc.cheques.searchHint')}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
        </FormField>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <Checkbox
            checked={filter.pdc === '1'}
            onCheckedChange={(v) => set({ pdc: v === true ? '1' : undefined })}
          />
          {t('acc.cheques.pdcOnly')}
        </label>
      </div>

      <QueryState
        isPending={cheques.isPending}
        error={cheques.error}
        onRetry={() => void cheques.refetch()}
      >
        {items.length === 0 ? (
          <EmptyState
            title={t('acc.cheques.empty')}
            description={t('acc.cheques.emptyHint')}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setDialog({ kind: 'receive' })}>
                  {t('acc.cheques.receive')}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('acc.cheques.no')}</TableHead>
                  <TableHead scope="col">{t('acc.cheques.date')}</TableHead>
                  <TableHead scope="col">{t('acc.cheques.party')}</TableHead>
                  <TableHead scope="col">{t('acc.cheques.bank')}</TableHead>
                  <TableHead scope="col" className="text-right">
                    {t('acc.cheques.amount')}
                  </TableHead>
                  <TableHead scope="col">{t('acc.cheques.status')}</TableHead>
                  <TableHead scope="col">{t('acc.cheques.vouchers')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('acc.cheques.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <span className="font-mono">{c.chequeNo}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t(`acc.cheques.dir.${c.direction}`)}
                        {c.mode === 'spoiled' ? ` · ${t('acc.cheques.spoiled')}` : ''}
                      </span>
                    </TableCell>
                    <TableCell>
                      <DateText value={c.chequeDate} locale={locale} />
                      {c.pdc ? (
                        <Badge variant="outline" className="ml-2">
                          {t('acc.cheques.pdc')}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>{c.partyName ?? '—'}</TableCell>
                    <TableCell>
                      {c.bankName ?? c.drawerBank ?? '—'}
                      {c.bankAccountNo ? (
                        <span className="block text-xs text-muted-foreground">
                          {c.bankAccountNo}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <MoneyText amount={c.amount} locale={locale} />
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_TONE[c.status]}>
                        {t(`acc.cheques.st.${c.status}`)}
                      </Badge>
                      {c.reason ? (
                        <span className="block max-w-48 truncate text-xs text-muted-foreground">
                          {c.reason}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {[c.voucherDocNo, c.clearDocNo, c.undoDocNo].filter(Boolean).join(' · ') ||
                        '—'}
                    </TableCell>
                    <TableCell>
                      {c.status === 'pending' ? (
                        <div className="flex justify-end gap-1">
                          {canClear ? (
                            <Button
                              size="sm"
                              variant="outline"
                              aria-label={t('acc.cheques.clearN', { no: c.chequeNo })}
                              onClick={() => setDialog({ kind: 'clear', cheque: c })}
                            >
                              {t('acc.cheques.clear')}
                            </Button>
                          ) : null}
                          {canBounce ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={t('acc.cheques.bounceN', { no: c.chequeNo })}
                              onClick={() => setDialog({ kind: 'bounce', cheque: c })}
                            >
                              {t('acc.cheques.bounce')}
                            </Button>
                          ) : null}
                          {canCancel ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={t('acc.cheques.cancelN', { no: c.chequeNo })}
                              onClick={() => setDialog({ kind: 'cancel', cheque: c })}
                            >
                              {t('acc.cheques.cancel')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-xl">
          {dialog ? <ChequeDialog dialog={dialog} onDone={() => setDialog(null)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Values = Record<string, string>;

function ChequeDialog({ dialog, onDone }: { dialog: NonNullable<Dialogs>; onDone: () => void }) {
  const { t, locale } = useI18n();
  const id = useId();
  const today = todayIn();
  const action = useChequeAction();
  const banks = useBankAccounts();
  const picker = useAccountPicker(dialog.kind === 'receive' || dialog.kind === 'issue');
  const search = useLookupSearch();
  const labels = useFormLabels();
  const cheque = 'cheque' in dialog ? dialog.cheque : null;
  const [v, setV] = useState<Values>(() => ({
    date: cheque ? (cheque.chequeDate > today ? cheque.chequeDate : today) : today,
    chequeDate: today,
    bankAccountId: cheque?.bankAccountId ?? '',
  }));
  const [partyTitle, setPartyTitle] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));
  const activeBanks = (banks.data ?? []).filter((b) => b.active);
  const counterAccounts = (picker.data ?? []).filter(
    (a) => !a.isGroup && a.active && a.cashBank === 'none',
  );
  const counter = counterAccounts.find((a) => a.id === v['counterAccountId']);

  const title = {
    receive: t('acc.cheques.receiveTitle'),
    issue: t('acc.cheques.issueTitle'),
    spoil: t('acc.cheques.spoilTitle'),
    clear: t('acc.cheques.clearTitle', { no: cheque?.chequeNo ?? '' }),
    bounce: t('acc.cheques.bounceTitle', { no: cheque?.chequeNo ?? '' }),
    cancel: t('acc.cheques.cancelTitle', { no: cheque?.chequeNo ?? '' }),
  }[dialog.kind];

  const required = (keys: string[]) => {
    const e: Record<string, string> = {};
    for (const k of keys) if (!v[k]?.trim()) e[k] = t('form.required');
    for (const k of ['amount', 'charges'])
      if (v[k]?.trim() && !MONEY.test(v[k].trim())) e[k] = t('acc.cheques.amountInvalid');
    const withParty = dialog.kind === 'receive' || dialog.kind === 'issue';
    if (withParty && counter && counter.control !== 'none' && !v['partyId'])
      e['partyId'] = t('acc.lines.partyNeeded');
    return e;
  };

  const build = (): ChequeAction | null => {
    const s = (k: string) => v[k]?.trim() || null;
    switch (dialog.kind) {
      case 'receive':
        return {
          kind: 'receive',
          body: {
            chequeNo: s('chequeNo') ?? '',
            chequeDate: v['chequeDate']!,
            amount: s('amount') ?? '',
            counterAccountId: v['counterAccountId']!,
            partyId: s('partyId'),
            drawerBank: s('drawerBank'),
            receivedOn: v['date']!,
            bankAccountId: s('bankAccountId'),
            narration: s('narration'),
          },
        };
      case 'issue':
        return {
          kind: 'issue',
          body: {
            bankAccountId: v['bankAccountId']!,
            chequeNo: s('chequeNo'),
            chequeDate: v['chequeDate']!,
            amount: s('amount') ?? '',
            counterAccountId: v['counterAccountId']!,
            partyId: s('partyId'),
            issuedOn: v['date']!,
            narration: s('narration'),
          },
        };
      case 'spoil':
        return {
          kind: 'spoil',
          body: {
            bankAccountId: v['bankAccountId']!,
            chequeNo: s('chequeNo'),
            reason: s('reason') ?? '',
          },
        };
      case 'clear':
        return {
          kind: 'clear',
          id: cheque!.id,
          body: { date: v['date']!, bankAccountId: s('bankAccountId'), version: cheque!.version },
        };
      case 'bounce':
        return {
          kind: 'bounce',
          id: cheque!.id,
          body: {
            date: v['date']!,
            reason: s('reason') ?? '',
            charges: s('charges'),
            bankAccountId: s('bankAccountId'),
            version: cheque!.version,
          },
        };
      case 'cancel':
        return {
          kind: 'cancel',
          id: cheque!.id,
          body: { date: v['date']!, reason: s('reason') ?? '', version: cheque!.version },
        };
    }
  };

  const needs: Record<NonNullable<Dialogs>['kind'], string[]> = {
    receive: ['chequeNo', 'chequeDate', 'amount', 'counterAccountId', 'date'],
    issue: ['bankAccountId', 'chequeDate', 'amount', 'counterAccountId', 'date'],
    spoil: ['bankAccountId', 'reason'],
    clear: [
      'date',
      ...(cheque?.mode === 'in_hand' && !cheque.bankAccountId ? ['bankAccountId'] : []),
    ],
    bounce: ['date', 'reason'],
    cancel: ['reason'],
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = required(needs[dialog.kind]);
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    const a = build();
    if (!a) return;
    action.mutate(a, {
      onSuccess: (c) => {
        toast.success(t(`acc.cheques.done.${dialog.kind}`, { no: c.chequeNo }));
        onDone();
      },
      onError: (error) => {
        if (isApiError(error) && error.details?.length) {
          const mapped: Record<string, string> = {};
          for (const d of error.details) mapped[d.path] = d.message;
          setErrors(mapped);
        }
        toast.error(isApiError(error) ? error.message : t('errors.network'));
      },
    });
  };

  const field = (
    key: string,
    label: string,
    input: (p: FormFieldControlProps) => ReactNode,
    hint?: string,
  ) => (
    <FormField
      id={`${id}-${key}`}
      label={label}
      {...(errors[key] ? { error: errors[key] } : {})}
      {...(hint ? { hint } : {})}
    >
      {(p) => input(p)}
    </FormField>
  );
  const text = (key: string, label: string, extra: ComponentProps<typeof Input> = {}) =>
    field(key, label, (p) => (
      <Input {...p} {...extra} value={v[key] ?? ''} onChange={(e) => put(key, e.target.value)} />
    ));
  const bankSelect = (optional: boolean, hint?: string) =>
    field(
      'bankAccountId',
      optional ? t('acc.cheques.depositTo') : t('acc.cheques.bank'),
      (p) => (
        <NativeSelect
          {...p}
          value={v['bankAccountId'] ?? ''}
          onChange={(e) => put('bankAccountId', e.target.value)}
        >
          <option value="">
            {optional ? t('acc.cheques.later') : t('acc.cheques.chooseBank')}
          </option>
          {activeBanks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.bankName} {b.accountNo ?? ''} ({b.accountCode})
            </option>
          ))}
        </NativeSelect>
      ),
      hint,
    );
  const nextLeaf = activeBanks
    .find((b) => b.id === v['bankAccountId'])
    ?.chequeBooks.find((k) => k.active && k.nextLeaf)?.nextLeaf;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{t(`acc.cheques.help.${dialog.kind}`)}</DialogDescription>
      </DialogHeader>
      {cheque ? (
        <p className="rounded-card bg-muted px-3 py-2 text-sm">
          {cheque.partyName ?? '—'} · <MoneyText amount={cheque.amount} locale={locale} /> ·{' '}
          <DateText value={cheque.chequeDate} locale={locale} />
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {dialog.kind === 'receive' || dialog.kind === 'issue' ? (
          <>
            {dialog.kind === 'issue' ? bankSelect(false) : null}
            {text(
              'chequeNo',
              t('acc.cheques.no'),
              dialog.kind === 'issue' ? { placeholder: nextLeaf ?? '' } : {},
            )}
            {text('chequeDate', t('acc.cheques.chequeDate'), { type: 'date' })}
            {text('amount', t('acc.cheques.amount'), { inputMode: 'decimal' })}
            {text(
              'date',
              dialog.kind === 'receive' ? t('acc.cheques.receivedOn') : t('acc.cheques.issuedOn'),
              { type: 'date' },
            )}
            {field(
              'counterAccountId',
              dialog.kind === 'receive'
                ? t('acc.cheques.creditAccount')
                : t('acc.cheques.debitAccount'),
              (p) => (
                <NativeSelect
                  {...p}
                  value={v['counterAccountId'] ?? ''}
                  onChange={(e) => put('counterAccountId', e.target.value)}
                >
                  <option value="">{t('acc.mappings.choose')}</option>
                  {counterAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                    </option>
                  ))}
                </NativeSelect>
              ),
            )}
            {field('partyId', t('acc.cheques.party'), (p) => (
              <LookupInput
                id={p.id}
                value={v['partyId'] || null}
                title={partyTitle}
                search={(query) => search('core_admin.party', query)}
                onChange={(value, option) => {
                  put('partyId', value ?? '');
                  setPartyTitle(option?.title ?? null);
                }}
                labels={labels}
                invalid={Boolean(errors['partyId'])}
                describedBy={p['aria-describedby']}
              />
            ))}
            {dialog.kind === 'receive' ? (
              <>
                {text('drawerBank', t('acc.cheques.drawerBank'))}
                {bankSelect(true)}
              </>
            ) : null}
            <div className="sm:col-span-2">
              {field('narration', t('acc.cheques.narration'), (p) => (
                <Textarea
                  {...p}
                  rows={2}
                  value={v['narration'] ?? ''}
                  onChange={(e) => put('narration', e.target.value)}
                />
              ))}
            </div>
          </>
        ) : null}
        {dialog.kind === 'spoil' ? (
          <>
            {bankSelect(false)}
            {text('chequeNo', t('acc.cheques.no'), { placeholder: nextLeaf ?? '' })}
          </>
        ) : null}
        {dialog.kind === 'clear' || dialog.kind === 'bounce' || dialog.kind === 'cancel'
          ? text('date', t(`acc.cheques.dateOf.${dialog.kind}`), { type: 'date' })
          : null}
        {dialog.kind === 'clear' && cheque?.mode === 'in_hand' ? bankSelect(false) : null}
        {dialog.kind === 'bounce' ? (
          <>
            {text('charges', t('acc.cheques.charges'), { inputMode: 'decimal' })}
            {bankSelect(true, t('acc.cheques.chargesBankHint'))}
          </>
        ) : null}
        {dialog.kind === 'bounce' || dialog.kind === 'cancel' || dialog.kind === 'spoil' ? (
          <div className="sm:col-span-2">
            {field('reason', t('acc.cheques.reason'), (p) => (
              <Textarea
                {...p}
                rows={2}
                value={v['reason'] ?? ''}
                onChange={(e) => put('reason', e.target.value)}
              />
            ))}
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button
          type="submit"
          variant={dialog.kind === 'bounce' ? 'destructive' : 'default'}
          disabled={action.isPending}
        >
          {action.isPending ? t('admin.saving') : t(`acc.cheques.submit.${dialog.kind}`)}
        </Button>
      </DialogFooter>
    </form>
  );
}
