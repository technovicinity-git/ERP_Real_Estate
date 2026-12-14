'use client';
// Inter-book transfers (P5b-01, accounting.md §1.1; list pattern 14 §4): money between the
// company's books and its fund books (project joint accounts) moves only as an approved
// transfer = a payment voucher in the paying book and a receipt voucher in the receiving book.
// Drafted in the paying book (the current company); someone else approves it (posting both
// vouchers) or cancels the draft. Transfers received into this book are listed too.
import {
  isApiError,
  useAccountPicker,
  useApproveInterBookTransfer,
  useBookAccounts,
  useBooks,
  useCan,
  useCancelInterBookTransfer,
  useCreateInterBookTransfer,
  useInterBookTransfers,
  useMe,
} from '@nexus/api-client';
import { type Book, type InterBookTransfer, todayIn } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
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
  MoneyText,
  NativeSelect,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@nexus/ui';
import { type FormEvent, type ReactNode, useId, useState } from 'react';

import { QueryState } from '../admin/common';
import { useCurrentCompany } from '../shell/use-shell-data';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
type Status = InterBookTransfer['status'];
const STATUS_TONE: Record<Status, 'outline' | 'secondary' | 'default'> = {
  draft: 'outline',
  posted: 'default',
  cancelled: 'secondary',
};
type Dialogs =
  | { kind: 'new' }
  | { kind: 'approve'; transfer: InterBookTransfer }
  | { kind: 'cancel'; transfer: InterBookTransfer }
  | null;

/** Books money can move to from `from`: its fund books, its owner, or sibling fund books. */
export function transferTargets(from: Book | undefined, books: readonly Book[]): Book[] {
  if (!from) return [];
  return books.filter(
    (b) =>
      b.id !== from.id &&
      !b.closedAt &&
      (from.kind === 'fund' || b.kind === 'fund') &&
      (b.parentCompanyId === from.id ||
        from.parentCompanyId === b.id ||
        (from.parentCompanyId !== null && b.parentCompanyId === from.parentCompanyId)),
  );
}

const bookName = (
  t: (key: 'shell.company.fundBook', values: { company: string }) => string,
  b: Book,
) => (b.kind === 'fund' ? t('shell.company.fundBook', { company: b.name }) : b.name);

export function InterBookTransfers() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<Status | ''>('');
  const transfers = useInterBookTransfers(status || undefined);
  const { company } = useCurrentCompany();
  const me = useMe();
  const canCreate = useCan('acc.inter_book_transfer.create');
  const canApprove = useCan('acc.inter_book_transfer.approve');
  const canCancel = useCan('acc.inter_book_transfer.cancel');
  const [dialog, setDialog] = useState<Dialogs>(null);
  const items = transfers.data ?? [];
  const myId = me.data?.user.id;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('acc.ibt.title')}
        description={t('acc.ibt.description')}
        actions={
          canCreate ? (
            <Button onClick={() => setDialog({ kind: 'new' })}>{t('acc.ibt.new')}</Button>
          ) : null
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <FormField label={t('acc.ibt.status')} className="w-48">
          {(p) => (
            <NativeSelect
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as Status | '')}
            >
              <option value="">{t('acc.ibt.allStatuses')}</option>
              {(['draft', 'posted', 'cancelled'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`acc.ibt.st.${s}`)}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
      </div>
      <QueryState
        isPending={transfers.isPending}
        error={transfers.error}
        onRetry={() => void transfers.refetch()}
      >
        {items.length === 0 ? (
          <EmptyState
            title={t('acc.ibt.empty')}
            description={t('acc.ibt.emptyHint')}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setDialog({ kind: 'new' })}>
                  {t('acc.ibt.new')}
                </Button>
              ) : null
            }
          />
        ) : (
          <div
            className="relative overflow-x-auto rounded-card border"
            role="region"
            // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            aria-label={t('acc.ibt.title')}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('acc.ibt.no')}</TableHead>
                  <TableHead scope="col">{t('acc.ibt.date')}</TableHead>
                  <TableHead scope="col">{t('acc.ibt.fromTo')}</TableHead>
                  <TableHead scope="col">{t('acc.ibt.purpose')}</TableHead>
                  <TableHead scope="col" className="text-right">
                    {t('acc.ibt.amount')}
                  </TableHead>
                  <TableHead scope="col">{t('acc.ibt.status')}</TableHead>
                  <TableHead scope="col">{t('acc.ibt.vouchers')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('acc.ibt.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((x) => {
                  const paying = x.fromBook.id === company?.id;
                  const mine = x.createdBy !== null && x.createdBy === myId;
                  return (
                    <TableRow key={x.id}>
                      <TableCell className="font-mono">{x.docNo}</TableCell>
                      <TableCell>
                        <DateText value={x.transferDate} locale={locale} />
                      </TableCell>
                      <TableCell>
                        {bookName(t, x.fromBook)}
                        <span className="block text-xs text-muted-foreground">
                          {t('acc.ibt.to', { book: bookName(t, x.toBook) })}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-64">
                        <span className="line-clamp-2">{x.purpose}</span>
                      </TableCell>
                      <TableCell className="text-right">
                        <MoneyText amount={x.amount} locale={locale} />
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_TONE[x.status]}>{t(`acc.ibt.st.${x.status}`)}</Badge>
                        {x.cancelReason ? (
                          <span className="block max-w-48 truncate text-xs text-muted-foreground">
                            {x.cancelReason}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {[x.fromVoucher?.docNo, x.toVoucher?.docNo].filter(Boolean).join(' · ') ||
                          '—'}
                      </TableCell>
                      <TableCell>
                        {x.status === 'draft' && paying ? (
                          <div className="flex justify-end gap-1">
                            {canApprove ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={mine}
                                title={mine ? t('acc.ibt.notOwn') : undefined}
                                aria-label={t('acc.ibt.approveN', { no: x.docNo })}
                                onClick={() => setDialog({ kind: 'approve', transfer: x })}
                              >
                                {t('acc.ibt.approve')}
                              </Button>
                            ) : null}
                            {canCancel ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={t('acc.ibt.cancelN', { no: x.docNo })}
                                onClick={() => setDialog({ kind: 'cancel', transfer: x })}
                              >
                                {t('acc.ibt.cancel')}
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-xl">
          {dialog?.kind === 'new' ? <NewTransfer onDone={() => setDialog(null)} /> : null}
          {dialog?.kind === 'approve' || dialog?.kind === 'cancel' ? (
            <Decide dialog={dialog} onDone={() => setDialog(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Values = Record<string, string>;

function useFields(id: string, errors: Record<string, string>) {
  return (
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
}

function NewTransfer({ onDone }: { onDone: () => void }) {
  const { t, locale } = useI18n();
  const id = useId();
  const books = useBooks();
  const { company } = useCurrentCompany();
  const picker = useAccountPicker();
  const create = useCreateInterBookTransfer();
  const [v, setV] = useState<Values>({ transferDate: todayIn() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));
  const from = (books.data ?? []).find((b) => b.id === company?.id);
  const targets = transferTargets(from, books.data ?? []);
  const other = useBookAccounts(v['toCompanyId'] || null);
  const field = useFields(id, errors);
  const name = (a: { code: string; name: string; nameBn: string | null }) =>
    `${a.code} ${locale === 'bn' && a.nameBn ? a.nameBn : a.name}`;
  const postable = (picker.data ?? []).filter((a) => !a.isGroup && a.active);
  const cash = postable.filter((a) => a.cashBank !== 'none');
  const counters = postable.filter(
    (a) => a.cashBank === 'none' && a.control === 'none' && !a.requiresCostCenter,
  );
  const otherCash = (other.data?.items ?? []).filter((a) => a.cashBank !== 'none');
  const otherCounters = (other.data?.items ?? []).filter(
    (a) => a.cashBank === 'none' && a.control === 'none' && !a.requiresCostCenter,
  );
  const defaultOf = (key: 'accountId' | 'counterAccountId') => {
    const found = (other.data?.items ?? []).find((a) => a.id === other.data?.defaults[key]);
    return found ? t('acc.ibt.defaultIs', { account: name(found) }) : t('acc.ibt.defaultNone');
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    for (const k of ['toCompanyId', 'transferDate', 'amount', 'purpose', 'fromAccountId'])
      if (!v[k]?.trim()) found[k] = t('form.required');
    if (v['amount']?.trim() && !MONEY.test(v['amount'].trim()))
      found['amount'] = t('acc.cheques.amountInvalid');
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    const opt = (k: string) => (v[k] ? { [k]: v[k] } : {});
    create.mutate(
      {
        toCompanyId: v['toCompanyId']!,
        transferDate: v['transferDate']!,
        amount: v['amount']!.trim(),
        purpose: v['purpose']!.trim(),
        fromAccountId: v['fromAccountId']!,
        ...opt('fromCounterAccountId'),
        ...opt('toAccountId'),
        ...opt('toCounterAccountId'),
      },
      {
        onSuccess: (x) => {
          toast.success(t('acc.ibt.created', { no: x.docNo }));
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
      },
    );
  };

  const select =
    (
      key: string,
      options: { id: string; code: string; name: string; nameBn: string | null }[],
      empty: string,
    ) =>
    (p: FormFieldControlProps) => (
      <NativeSelect {...p} value={v[key] ?? ''} onChange={(e) => put(key, e.target.value)}>
        <option value="">{empty}</option>
        {options.map((a) => (
          <option key={a.id} value={a.id}>
            {name(a)}
          </option>
        ))}
      </NativeSelect>
    );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('acc.ibt.newTitle')}</DialogTitle>
        <DialogDescription>
          {t('acc.ibt.newHelp', { book: from ? bookName(t, from) : '' })}
        </DialogDescription>
      </DialogHeader>
      <QueryState
        isPending={books.isPending || picker.isPending}
        error={books.error ?? picker.error}
        onRetry={() => {
          void books.refetch();
          void picker.refetch();
        }}
      >
        {targets.length === 0 ? (
          <p className="rounded-card bg-muted px-3 py-2 text-sm">{t('acc.ibt.noTargets')}</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              {field('toCompanyId', t('acc.ibt.toBook'), (p) => (
                <NativeSelect
                  {...p}
                  value={v['toCompanyId'] ?? ''}
                  onChange={(e) =>
                    setV((x) => ({
                      ...x,
                      toCompanyId: e.target.value,
                      toAccountId: '',
                      toCounterAccountId: '',
                    }))
                  }
                >
                  <option value="">{t('acc.ibt.chooseBook')}</option>
                  {targets.map((b) => (
                    <option key={b.id} value={b.id}>
                      {bookName(t, b)}
                    </option>
                  ))}
                </NativeSelect>
              ))}
            </div>
            {field('amount', t('acc.ibt.amount'), (p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={v['amount'] ?? ''}
                onChange={(e) => put('amount', e.target.value)}
              />
            ))}
            {field('transferDate', t('acc.ibt.date'), (p) => (
              <Input
                {...p}
                type="date"
                value={v['transferDate'] ?? ''}
                onChange={(e) => put('transferDate', e.target.value)}
              />
            ))}
            {field(
              'fromAccountId',
              t('acc.ibt.payFrom'),
              select('fromAccountId', cash, t('acc.mappings.choose')),
            )}
            {field(
              'fromCounterAccountId',
              t('acc.ibt.fromCounter'),
              select('fromCounterAccountId', counters, t('acc.ibt.useDefault')),
            )}
            {field(
              'toAccountId',
              t('acc.ibt.receiveInto'),
              select('toAccountId', otherCash, t('acc.ibt.useDefault')),
              v['toCompanyId'] ? defaultOf('accountId') : undefined,
            )}
            {field(
              'toCounterAccountId',
              t('acc.ibt.toCounter'),
              select('toCounterAccountId', otherCounters, t('acc.ibt.useDefault')),
              v['toCompanyId'] ? defaultOf('counterAccountId') : undefined,
            )}
            <div className="sm:col-span-2">
              {field('purpose', t('acc.ibt.purpose'), (p) => (
                <Textarea
                  {...p}
                  rows={2}
                  value={v['purpose'] ?? ''}
                  onChange={(e) => put('purpose', e.target.value)}
                />
              ))}
            </div>
          </div>
        )}
      </QueryState>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending || targets.length === 0}>
          {create.isPending ? t('admin.saving') : t('acc.ibt.saveDraft')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Decide({
  dialog,
  onDone,
}: {
  dialog: { kind: 'approve' | 'cancel'; transfer: InterBookTransfer };
  onDone: () => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const approve = useApproveInterBookTransfer();
  const cancel = useCancelInterBookTransfer();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const x = dialog.transfer;
  const pending = approve.isPending || cancel.isPending;
  const fail = (e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network'));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (dialog.kind === 'approve') {
      approve.mutate(
        { id: x.id, version: x.version },
        {
          onSuccess: (r) => {
            toast.success(
              t('acc.ibt.approved', {
                no: r.docNo,
                vouchers: [r.fromVoucher?.docNo, r.toVoucher?.docNo].filter(Boolean).join(', '),
              }),
            );
            onDone();
          },
          onError: fail,
        },
      );
      return;
    }
    if (reason.trim().length < 3) {
      setError(t('form.required'));
      document.getElementById(`${id}-reason`)?.focus();
      return;
    }
    cancel.mutate(
      { id: x.id, version: x.version, reason: reason.trim() },
      {
        onSuccess: (r) => {
          toast.success(t('acc.ibt.cancelled', { no: r.docNo }));
          onDone();
        },
        onError: fail,
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {t(dialog.kind === 'approve' ? 'acc.ibt.approveTitle' : 'acc.ibt.cancelTitle', {
            no: x.docNo,
          })}
        </DialogTitle>
        <DialogDescription>
          {dialog.kind === 'approve'
            ? t('acc.ibt.approveHelp', {
                from: bookName(t, x.fromBook),
                to: bookName(t, x.toBook),
              })
            : t('acc.ibt.cancelHelp')}
        </DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-card bg-muted px-3 py-2 text-sm">
        <dt className="text-muted-foreground">{t('acc.ibt.amount')}</dt>
        <dd>
          <MoneyText amount={x.amount} locale={locale} />
        </dd>
        <dt className="text-muted-foreground">{bookName(t, x.fromBook)}</dt>
        <dd>
          {t('acc.ibt.drCr', {
            dr: `${x.fromCounterAccount.code} ${x.fromCounterAccount.name}`,
            cr: `${x.fromAccount.code} ${x.fromAccount.name}`,
          })}
        </dd>
        <dt className="text-muted-foreground">{bookName(t, x.toBook)}</dt>
        <dd>
          {t('acc.ibt.drCr', {
            dr: `${x.toAccount.code} ${x.toAccount.name}`,
            cr: `${x.toCounterAccount.code} ${x.toCounterAccount.name}`,
          })}
        </dd>
        <dt className="text-muted-foreground">{t('acc.ibt.purpose')}</dt>
        <dd>{x.purpose}</dd>
      </dl>
      {dialog.kind === 'cancel' ? (
        <FormField id={`${id}-reason`} label={t('acc.ibt.reason')} {...(error ? { error } : {})}>
          {(p) => (
            <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          )}
        </FormField>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button
          type="submit"
          variant={dialog.kind === 'cancel' ? 'destructive' : 'default'}
          disabled={pending}
        >
          {pending
            ? t('admin.saving')
            : t(dialog.kind === 'approve' ? 'acc.ibt.approveSubmit' : 'acc.ibt.cancelSubmit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
