'use client';
// Bank reconciliation (08-MODULES/accounting.md §1, P4-05): pick a bank account and a date;
// the summary compares the book balance (less deposits the bank hasn't shown, plus payments it
// hasn't paid) with the bank statement. Import the bank's CSV (columns guessed and editable,
// preview first, duplicates skipped), accept the suggested matches (same amount and direction,
// cheque number or nearest date), match by hand, mark entries cleared without a statement, post
// a bank-only line (charges, interest) to an account, and unmatch a mistake.
import {
  isApiError,
  useAccountPicker,
  useBankAccounts,
  useCan,
  useDeleteStatement,
  useImportStatement,
  usePostStatementLine,
  useReconcile,
  useReconciliation,
  useUnreconcile,
} from '@nexus/api-client';
import {
  type BookEntry,
  Decimal,
  type StatementColumns,
  type StatementImportResponse,
  type StatementLine,
  todayIn,
} from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  Checkbox,
  cn,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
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
  toast,
} from '@nexus/ui';
import { type FormEvent, useState } from 'react';

import { QueryState } from '../admin/common';

const COLUMN_KEYS = [
  'date',
  'description',
  'reference',
  'withdrawal',
  'deposit',
  'amount',
  'balance',
] as const;

const money = (e: { debit: string; credit: string }) =>
  new Decimal(e.debit).isZero() ? `-${e.credit}` : e.debit;
const lineMoney = (l: { withdrawal: string; deposit: string }) =>
  new Decimal(l.withdrawal).isZero() ? l.deposit : `-${l.withdrawal}`;

function useErrorToast() {
  const { t } = useI18n();
  return (error: unknown) => toast.error(isApiError(error) ? error.message : t('errors.network'));
}

export function BankReconciliation() {
  const { t, locale } = useI18n();
  const banks = useBankAccounts();
  const [chosen, setChosen] = useState<string | null>(null);
  const bankId = chosen ?? banks.data?.find((b) => b.active)?.id ?? null;
  const [asOf, setAsOf] = useState(todayIn());
  const rec = useReconciliation(bankId, asOf);
  const canReconcile = useCan('acc.bank.reconcile');
  const canPost = useCan('acc.voucher.post');
  const reconcile = useReconcile(bankId ?? '');
  const unreconcile = useUnreconcile(bankId ?? '');
  const removeStatement = useDeleteStatement(bankId ?? '');
  const onError = useErrorToast();
  const [entries, setEntries] = useState<ReadonlySet<string>>(new Set());
  const [line, setLine] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [posting, setPosting] = useState<StatementLine | null>(null);
  const data = rec.data;
  const suggestedFor = new Map((data?.suggestions ?? []).map((s) => [s.ledgerEntryId, s]));
  const suggestedLines = new Set((data?.suggestions ?? []).map((s) => s.statementLineId));
  const selectedEntry = entries.size === 1 ? data?.book.find((b) => entries.has(b.id)) : undefined;
  const selectedLine = data?.statement.find((l) => l.id === line);
  const canMatch =
    selectedEntry && selectedLine && money(selectedEntry) === lineMoney(selectedLine);
  const reset = () => {
    setEntries(new Set());
    setLine(null);
  };
  const difference = data?.summary.difference;

  const doReconcile = (
    matches: { ledgerEntryId: string; statementLineId?: string; clearedOn?: string }[],
    message: string,
  ) =>
    reconcile.mutate(
      { matches },
      {
        onSuccess: (out) => {
          toast.success(t(message as 'acc.recon.matched', { count: out.reconciled }));
          reset();
        },
        onError,
      },
    );

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageHeader
        title={t('acc.recon.title')}
        description={t('acc.recon.description')}
        actions={
          canReconcile && bankId ? (
            <Button size="sm" onClick={() => setImporting(true)}>
              {t('acc.recon.import')}
            </Button>
          ) : null
        }
      />
      <QueryState
        isPending={banks.isPending}
        error={banks.error}
        onRetry={() => void banks.refetch()}
      >
        {(banks.data ?? []).length === 0 ? (
          <EmptyState title={t('acc.recon.noBanks')} description={t('acc.recon.noBanksHint')} />
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3 rounded-card border p-3">
              <FormField label={t('acc.cheques.bank')} className="w-72">
                {(p) => (
                  <NativeSelect
                    {...p}
                    value={bankId ?? ''}
                    onChange={(e) => {
                      setChosen(e.target.value);
                      reset();
                    }}
                  >
                    {(banks.data ?? []).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bankName} {b.accountNo ?? ''} ({b.accountCode})
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label={t('acc.recon.asOf')} className="w-44">
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    value={asOf}
                    onChange={(e) => e.target.value && setAsOf(e.target.value)}
                  />
                )}
              </FormField>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {(
                [
                  ['acc.recon.bookBalance', data?.summary.bookBalance],
                  ['acc.recon.unclearedDeposits', data?.summary.unclearedDeposits],
                  ['acc.recon.unpresentedPayments', data?.summary.unpresentedPayments],
                  ['acc.recon.expected', data?.summary.expectedBankBalance],
                  ['acc.recon.statementBalance', data?.summary.statementBalance],
                ] as const
              ).map(([label, amount]) => (
                <StatCard
                  key={label}
                  label={t(label)}
                  value={
                    amount === null || amount === undefined ? (
                      '—'
                    ) : (
                      <MoneyText amount={amount} locale={locale} highlightNegative />
                    )
                  }
                  loading={rec.isPending}
                  loadingLabel={t('state.loading')}
                />
              ))}
            </div>
            {difference !== undefined ? (
              <InlineAlert
                tone={
                  difference === null
                    ? 'info'
                    : new Decimal(difference).isZero()
                      ? 'success'
                      : 'warning'
                }
              >
                {difference === null ? (
                  t('acc.recon.noStatement')
                ) : new Decimal(difference).isZero() ? (
                  t('acc.recon.balanced')
                ) : (
                  <>
                    {t('acc.recon.difference')} <MoneyText amount={difference} locale={locale} />
                  </>
                )}
              </InlineAlert>
            ) : null}

            <QueryState
              isPending={rec.isPending}
              error={rec.error}
              onRetry={() => void rec.refetch()}
            >
              {data ? (
                <>
                  {canReconcile ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={!data.suggestions.length || reconcile.isPending}
                        onClick={() =>
                          doReconcile(
                            data.suggestions.map((s) => ({
                              ledgerEntryId: s.ledgerEntryId,
                              statementLineId: s.statementLineId,
                            })),
                            'acc.recon.matched',
                          )
                        }
                      >
                        {t('acc.recon.acceptSuggestions', { count: data.suggestions.length })}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canMatch || reconcile.isPending}
                        onClick={() =>
                          doReconcile(
                            [
                              {
                                ledgerEntryId: selectedEntry!.id,
                                statementLineId: selectedLine!.id,
                              },
                            ],
                            'acc.recon.matched',
                          )
                        }
                      >
                        {t('acc.recon.match')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!entries.size || Boolean(line) || reconcile.isPending}
                        onClick={() =>
                          doReconcile(
                            [...entries].map((id) => ({ ledgerEntryId: id, clearedOn: asOf })),
                            'acc.recon.cleared',
                          )
                        }
                      >
                        {t('acc.recon.markCleared', { count: entries.size })}
                      </Button>
                      {selectedEntry && selectedLine && !canMatch ? (
                        <p className="self-center text-xs text-muted-foreground">
                          {t('acc.recon.amountsDiffer')}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    <section aria-labelledby="recon-book" className="flex flex-col gap-2">
                      <h2 id="recon-book" className="text-sm font-semibold">
                        {t('acc.recon.book', { count: data.book.length })}
                      </h2>
                      {data.book.length === 0 ? (
                        <p className="rounded-card border p-4 text-sm text-muted-foreground">
                          {t('acc.recon.bookEmpty')}
                        </p>
                      ) : (
                        <div className="relative overflow-x-auto rounded-card border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead scope="col">
                                  <span className="sr-only">{t('acc.recon.select')}</span>
                                </TableHead>
                                <TableHead scope="col">{t('acc.cheques.date')}</TableHead>
                                <TableHead scope="col">{t('acc.recon.entry')}</TableHead>
                                <TableHead scope="col" className="text-right">
                                  {t('acc.cheques.amount')}
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {data.book.map((b) => (
                                <BookRow
                                  key={b.id}
                                  entry={b}
                                  checked={entries.has(b.id)}
                                  disabled={!canReconcile}
                                  suggested={suggestedFor.has(b.id)}
                                  onToggle={(on) =>
                                    setEntries((s) => {
                                      const next = new Set(s);
                                      if (on) next.add(b.id);
                                      else next.delete(b.id);
                                      return next;
                                    })
                                  }
                                />
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </section>

                    <section aria-labelledby="recon-bank" className="flex flex-col gap-2">
                      <h2 id="recon-bank" className="text-sm font-semibold">
                        {t('acc.recon.bank', { count: data.statement.length })}
                      </h2>
                      {data.statement.length === 0 ? (
                        <p className="rounded-card border p-4 text-sm text-muted-foreground">
                          {data.statements.length
                            ? t('acc.recon.bankEmpty')
                            : t('acc.recon.importFirst')}
                        </p>
                      ) : (
                        <div className="relative overflow-x-auto rounded-card border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead scope="col">
                                  <span className="sr-only">{t('acc.recon.select')}</span>
                                </TableHead>
                                <TableHead scope="col">{t('acc.cheques.date')}</TableHead>
                                <TableHead scope="col">{t('acc.recon.details')}</TableHead>
                                <TableHead scope="col" className="text-right">
                                  {t('acc.cheques.amount')}
                                </TableHead>
                                <TableHead scope="col">
                                  <span className="sr-only">{t('acc.cheques.actions')}</span>
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {data.statement.map((l) => {
                                const label = `${l.txnDate} ${l.description ?? ''} ${lineMoney(l)}`;
                                return (
                                  <TableRow
                                    key={l.id}
                                    data-state={line === l.id ? 'selected' : undefined}
                                  >
                                    <TableCell className="w-10">
                                      <input
                                        type="radio"
                                        name="statement-line"
                                        className="size-4"
                                        aria-label={t('acc.recon.pickLine', { line: label })}
                                        checked={line === l.id}
                                        disabled={!canReconcile}
                                        onChange={() => setLine(l.id)}
                                        onClick={() => line === l.id && setLine(null)}
                                      />
                                    </TableCell>
                                    <TableCell>
                                      <DateText value={l.txnDate} locale={locale} />
                                    </TableCell>
                                    <TableCell>
                                      {l.description ?? '—'}
                                      {l.reference ? (
                                        <span className="block font-mono text-xs text-muted-foreground">
                                          {l.reference}
                                        </span>
                                      ) : null}
                                      {suggestedLines.has(l.id) ? (
                                        <Badge variant="outline" className="mt-1">
                                          {t('acc.recon.suggested')}
                                        </Badge>
                                      ) : null}
                                    </TableCell>
                                    <TableCell className="text-right">
                                      <MoneyText
                                        amount={lineMoney(l)}
                                        locale={locale}
                                        highlightNegative
                                      />
                                    </TableCell>
                                    <TableCell>
                                      {canReconcile && canPost && !suggestedLines.has(l.id) ? (
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          aria-label={t('acc.recon.postN', { line: label })}
                                          onClick={() => setPosting(l)}
                                        >
                                          {t('acc.recon.post')}
                                        </Button>
                                      ) : null}
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </section>
                  </div>

                  {data.matched.length ? (
                    <section aria-labelledby="recon-matched" className="flex flex-col gap-2">
                      <h2 id="recon-matched" className="text-sm font-semibold">
                        {t('acc.recon.recent')}
                      </h2>
                      <div className="relative overflow-x-auto rounded-card border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead scope="col">{t('acc.recon.clearedOn')}</TableHead>
                              <TableHead scope="col">{t('acc.recon.entry')}</TableHead>
                              <TableHead scope="col">{t('acc.recon.details')}</TableHead>
                              <TableHead scope="col" className="text-right">
                                {t('acc.cheques.amount')}
                              </TableHead>
                              <TableHead scope="col">
                                <span className="sr-only">{t('acc.cheques.actions')}</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {data.matched.map((m) => (
                              <TableRow key={m.ledgerEntryId}>
                                <TableCell>
                                  <DateText value={m.clearedOn} locale={locale} />
                                </TableCell>
                                <TableCell className="font-mono text-xs">{m.docNo}</TableCell>
                                <TableCell>{m.statementText ?? t('acc.recon.byHand')}</TableCell>
                                <TableCell className="text-right">
                                  <MoneyText amount={money(m)} locale={locale} highlightNegative />
                                </TableCell>
                                <TableCell>
                                  {canReconcile ? (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      aria-label={t('acc.recon.unmatchN', { doc: m.docNo })}
                                      disabled={unreconcile.isPending}
                                      onClick={() =>
                                        unreconcile.mutate([m.ledgerEntryId], {
                                          onSuccess: () => toast.success(t('acc.recon.unmatched')),
                                          onError,
                                        })
                                      }
                                    >
                                      {t('acc.recon.unmatch')}
                                    </Button>
                                  ) : null}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </section>
                  ) : null}

                  {data.statements.length ? (
                    <section aria-labelledby="recon-statements" className="flex flex-col gap-2">
                      <h2 id="recon-statements" className="text-sm font-semibold">
                        {t('acc.recon.statements')}
                      </h2>
                      <ul className="divide-y rounded-card border text-sm">
                        {data.statements.map((s) => (
                          <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                            <span className="font-medium">
                              {s.fileName ?? t('acc.recon.statement')}
                            </span>
                            <span className="text-muted-foreground">
                              <DateText value={s.from} locale={locale} /> –{' '}
                              <DateText value={s.to} locale={locale} />
                            </span>
                            <span className="text-muted-foreground">
                              {t('acc.recon.linesMatched', {
                                lines: s.lineCount,
                                matched: s.matched,
                              })}
                            </span>
                            {canReconcile && s.matched === 0 ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="ml-auto"
                                disabled={removeStatement.isPending}
                                aria-label={t('acc.recon.deleteN', { name: s.fileName ?? s.from })}
                                onClick={() =>
                                  removeStatement.mutate(s.id, {
                                    onSuccess: () => toast.success(t('acc.recon.deleted')),
                                    onError,
                                  })
                                }
                              >
                                {t('acc.recon.delete')}
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                </>
              ) : null}
            </QueryState>
          </>
        )}
      </QueryState>

      <Dialog open={importing} onOpenChange={setImporting}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-3xl">
          {importing && bankId ? (
            <ImportDialog bankId={bankId} onDone={() => setImporting(false)} />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={posting !== null} onOpenChange={(open) => !open && setPosting(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
          {posting && bankId ? (
            <PostLineDialog bankId={bankId} line={posting} onDone={() => setPosting(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BookRow({
  entry,
  checked,
  disabled,
  suggested,
  onToggle,
}: {
  entry: BookEntry;
  checked: boolean;
  disabled: boolean;
  suggested: boolean;
  onToggle: (on: boolean) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <TableRow data-state={checked ? 'selected' : undefined}>
      <TableCell className="w-10">
        <Checkbox
          checked={checked}
          disabled={disabled}
          aria-label={t('acc.recon.pickEntry', { doc: entry.docNo })}
          onCheckedChange={(v) => onToggle(v === true)}
        />
      </TableCell>
      <TableCell>
        <DateText value={entry.postingDate} locale={locale} />
      </TableCell>
      <TableCell>
        <span className="font-mono text-xs">{entry.docNo}</span>
        {entry.chequeNo ? (
          <span className="ml-2 text-xs text-muted-foreground">
            {t('acc.recon.chequeNo', { no: entry.chequeNo })}
          </span>
        ) : null}
        <span className="block max-w-72 truncate text-xs text-muted-foreground">
          {entry.narration}
        </span>
        {suggested ? (
          <Badge variant="outline" className="mt-1">
            {t('acc.recon.suggested')}
          </Badge>
        ) : null}
      </TableCell>
      <TableCell className="text-right">
        <MoneyText amount={money(entry)} locale={locale} highlightNegative />
      </TableCell>
    </TableRow>
  );
}

function ImportDialog({ bankId, onDone }: { bankId: string; onDone: () => void }) {
  const { t, locale } = useI18n();
  const importer = useImportStatement(bankId);
  const onError = useErrorToast();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [dateFormat, setDateFormat] = useState<'dmy' | 'mdy' | 'ymd'>('dmy');
  const [columns, setColumns] = useState<Partial<Record<keyof StatementColumns, string>> | null>(
    null,
  );
  const [preview, setPreview] = useState<StatementImportResponse | null>(null);

  const run = (commit: boolean, cols = columns) => {
    if (!file) return;
    importer.mutate(
      {
        fileName: file.name,
        csv: file.text,
        dateFormat,
        commit,
        ...(cols?.date ? { columns: cols as StatementColumns } : {}),
      },
      {
        onSuccess: (out) => {
          if (commit) {
            toast.success(t('acc.recon.imported', { count: out.lines.length - out.duplicates }));
            onDone();
            return;
          }
          setPreview(out);
          setColumns(
            Object.fromEntries(
              Object.entries(out.columns).filter(([, v]) => typeof v === 'string'),
            ),
          );
        },
        onError,
      },
    );
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) {
      toast.error(t('acc.recon.fileTooBig'));
      return;
    }
    const text = await f.text();
    setFile({ name: f.name, text });
    setColumns(null);
    setPreview(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(Boolean(preview && !preview.errors.length));
  };
  const fresh = preview ? preview.lines.length - preview.duplicates : 0;

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('acc.recon.importTitle')}</DialogTitle>
        <DialogDescription>{t('acc.recon.importHelp')}</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label={t('acc.recon.file')}>
          {(p) => (
            <Input
              {...p}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          )}
        </FormField>
        <FormField label={t('acc.recon.dateFormat')}>
          {(p) => (
            <NativeSelect
              {...p}
              value={dateFormat}
              onChange={(e) => {
                setDateFormat(e.target.value as typeof dateFormat);
                setPreview(null);
              }}
            >
              <option value="dmy">{t('acc.recon.dmy')}</option>
              <option value="mdy">{t('acc.recon.mdy')}</option>
              <option value="ymd">{t('acc.recon.ymd')}</option>
            </NativeSelect>
          )}
        </FormField>
      </div>
      {preview ? (
        <fieldset className="grid grid-cols-2 gap-3 rounded-card border p-3 sm:grid-cols-4">
          <legend className="px-1 text-sm font-medium">{t('acc.recon.columns')}</legend>
          {COLUMN_KEYS.map((key) => (
            <FormField key={key} label={t(`acc.recon.col.${key}`)}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={columns?.[key] ?? ''}
                  onChange={(e) => {
                    const next = { ...columns };
                    if (e.target.value) next[key] = e.target.value;
                    else delete next[key];
                    setColumns(next);
                    run(false, next);
                  }}
                >
                  <option value="">{t('acc.recon.none')}</option>
                  {preview.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
          ))}
        </fieldset>
      ) : null}
      {preview?.errors.length ? (
        <div role="alert" className="rounded-card border border-danger p-3 text-sm">
          <p className="font-medium text-danger">
            {t('acc.recon.problems', { count: preview.errors.length })}
          </p>
          <ul className="mt-1 list-disc pl-5">
            {preview.errors.slice(0, 8).map((e) => (
              <li key={`${e.path}-${e.code}`}>{e.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {preview && preview.lines.length ? (
        <div className="max-h-64 overflow-auto rounded-card border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t('acc.cheques.date')}</TableHead>
                <TableHead scope="col">{t('acc.recon.details')}</TableHead>
                <TableHead scope="col" className="text-right">
                  {t('acc.cheques.amount')}
                </TableHead>
                <TableHead scope="col">{t('acc.recon.col.balance')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.lines.slice(0, 200).map((l) => (
                <TableRow key={l.row} className={cn(l.duplicate && 'text-muted-foreground')}>
                  <TableCell>
                    <DateText value={l.txnDate} locale={locale} />
                  </TableCell>
                  <TableCell>
                    {l.description ?? '—'}
                    {l.duplicate ? (
                      <Badge variant="secondary" className="ml-2">
                        {t('acc.recon.duplicate')}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <MoneyText amount={lineMoney(l)} locale={locale} highlightNegative />
                  </TableCell>
                  <TableCell>
                    {l.balance ? <MoneyText amount={l.balance} locale={locale} /> : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
      {preview ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t('acc.recon.previewSummary', {
            lines: fresh,
            duplicates: preview.duplicates,
            skipped: preview.skipped,
          })}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button
          type="submit"
          disabled={
            !file || importer.isPending || Boolean(preview && (preview.errors.length || !fresh))
          }
        >
          {importer.isPending
            ? t('admin.saving')
            : preview
              ? t('acc.recon.importN', { count: fresh })
              : t('acc.recon.preview')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PostLineDialog({
  bankId,
  line,
  onDone,
}: {
  bankId: string;
  line: StatementLine;
  onDone: () => void;
}) {
  const { t, locale } = useI18n();
  const post = usePostStatementLine(bankId);
  const picker = useAccountPicker();
  const onError = useErrorToast();
  const [accountId, setAccountId] = useState('');
  const [narration, setNarration] = useState(line.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const accounts = (picker.data ?? []).filter(
    (a) => !a.isGroup && a.active && a.cashBank === 'none',
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!accountId) {
      setError(t('form.required'));
      return;
    }
    post.mutate(
      { lineId: line.id, body: { accountId, narration: narration.trim() || null } },
      {
        onSuccess: (out) => {
          toast.success(t('acc.recon.postedAs', { doc: out.docNo }));
          onDone();
        },
        onError,
      },
    );
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('acc.recon.postTitle')}</DialogTitle>
        <DialogDescription>{t('acc.recon.postHelp')}</DialogDescription>
      </DialogHeader>
      <p className="rounded-card bg-muted px-3 py-2 text-sm">
        <DateText value={line.txnDate} locale={locale} /> · {line.description ?? '—'} ·{' '}
        <MoneyText amount={lineMoney(line)} locale={locale} highlightNegative />
      </p>
      <FormField label={t('acc.recon.postAccount')} {...(error ? { error } : {})}>
        {(p) => (
          <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t('acc.mappings.choose')}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
      <FormField label={t('acc.cheques.narration')}>
        {(p) => <Input {...p} value={narration} onChange={(e) => setNarration(e.target.value)} />}
      </FormField>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={post.isPending}>
          {post.isPending ? t('admin.saving') : t('acc.recon.postSubmit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
