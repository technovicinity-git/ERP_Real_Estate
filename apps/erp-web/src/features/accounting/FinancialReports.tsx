'use client';
// Financial reports (08-MODULES/accounting.md §5, P4-07): ledgers (general, party, cash and
// bank books), day book, trial balance, profit & loss, balance sheet, cash flow, aging, cost
// centres, budget vs actual. Report pattern (14 §4): options on top, the report below with
// totals, CSV export (acc.report.export, audited) and print. Amounts are decimal strings shown
// with MoneyText — never JS numbers.
import {
  useAccountingReport,
  useAccountPicker,
  useCan,
  useExportAccountingReport,
  useFiscalYears,
  useLookupSearch,
} from '@nexus/api-client';
import {
  type AccountingReport,
  type AccountingReportKey,
  type AccountingReportQuery,
  AGING_BUCKET_KEYS,
  todayIn,
} from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  DateText,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  LookupInput,
  MoneyText,
  NativeSelect,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';

import { saveBlob } from '../../lib/download';
import { QueryState } from '../admin/common';
import { useFormLabels } from '../metadata/labels';

const GROUPS: { key: 'books' | 'statements' | 'analysis'; reports: AccountingReportKey[] }[] = [
  {
    key: 'books',
    reports: ['general_ledger', 'party_ledger', 'cash_book', 'bank_book', 'day_book'],
  },
  { key: 'statements', reports: ['trial_balance', 'profit_loss', 'balance_sheet', 'cash_flow'] },
  { key: 'analysis', reports: ['aging', 'cost_center', 'budget_vs_actual'] },
];

/** Translation keys are lowerCamel (`acc.reports.kind.generalLedger`). */
const KIND_KEY = {
  general_ledger: 'generalLedger',
  party_ledger: 'partyLedger',
  cash_book: 'cashBook',
  bank_book: 'bankBook',
  day_book: 'dayBook',
  trial_balance: 'trialBalance',
  profit_loss: 'profitLoss',
  balance_sheet: 'balanceSheet',
  cash_flow: 'cashFlow',
  aging: 'aging',
  cost_center: 'costCenter',
  budget_vs_actual: 'budgetVsActual',
} as const satisfies Record<AccountingReportKey, string>;
const BUCKET_KEY = {
  '0_30': 'upTo30',
  '31_60': 'from31To60',
  '61_90': 'from61To90',
  '90_plus': 'over90',
} as const;

/** Which options a report takes. */
const OPTIONS: Record<AccountingReportKey, readonly string[]> = {
  general_ledger: ['period', 'account', 'costCenter'],
  party_ledger: ['period', 'party', 'account'],
  cash_book: ['period', 'cashAccount'],
  bank_book: ['period', 'bankAccount'],
  day_book: ['range'],
  trial_balance: ['period', 'showZero', 'groupsOnly'],
  profit_loss: ['period', 'costCenter', 'showZero'],
  balance_sheet: ['asOf', 'showZero'],
  cash_flow: ['period'],
  aging: ['asOf', 'nature', 'party'],
  cost_center: ['period', 'costCenter'],
  budget_vs_actual: ['fiscalYear', 'to'],
};

const num = 'text-end tabular-nums';

export function FinancialReports({ initial = 'trial_balance' }: { initial?: AccountingReportKey }) {
  const { t, locale } = useI18n();
  const today = todayIn();
  const [key, setKey] = useState<AccountingReportKey>(initial);
  const [q, setQ] = useState<AccountingReportQuery>({});
  const [titles, setTitles] = useState<Record<string, string | null>>({});
  const years = useFiscalYears();
  const accounts = useAccountPicker();
  const search = useLookupSearch();
  const labels = useFormLabels();
  const canExport = useCan('acc.report.export');
  const exporter = useExportAccountingReport();
  const opts = OPTIONS[key];
  const has = (o: string) => opts.includes(o);
  const current = years.data?.find((y) => y.startDate <= today && y.endDate >= today);
  const fiscalYearId = q.fiscalYearId ?? (q.from || q.to ? undefined : current?.id);

  // Only the options this report takes go to the server.
  const query: AccountingReportQuery = {};
  if (has('period') || has('fiscalYear')) {
    if (fiscalYearId && !q.from && !q.to) query.fiscalYearId = fiscalYearId;
    if (q.from && has('period')) query.from = q.from;
    if (q.to) query.to = q.to;
  }
  if (has('range')) {
    query.from = q.from ?? today;
    query.to = q.to ?? q.from ?? today;
  }
  if (has('to') && q.to) query.to = q.to;
  if (has('asOf')) query.asOf = q.asOf ?? today;
  if ((has('account') || has('cashAccount') || has('bankAccount')) && q.accountId)
    query.accountId = q.accountId;
  if (has('party') && q.partyId) query.partyId = q.partyId;
  if (has('costCenter') && q.costCenterId) query.costCenterId = q.costCenterId;
  if (has('nature')) query.nature = q.nature ?? 'receivable';
  if (has('showZero') && q.showZero) query.showZero = true;
  if (has('groupsOnly') && q.groupsOnly) query.groupsOnly = true;

  const needs =
    key === 'general_ledger' && !query.accountId
      ? t('acc.reports.chooseAccount')
      : key === 'party_ledger' && !query.partyId
        ? t('acc.reports.chooseParty')
        : null;
  const report = useAccountingReport(key, query, needs === null);
  const put = (patch: Partial<AccountingReportQuery>) => setQ((x) => ({ ...x, ...patch }));
  const accountName = (a: { name: string; nameBn: string | null }) =>
    locale === 'bn' && a.nameBn ? a.nameBn : a.name;
  const pickable = (accounts.data ?? []).filter((a) => a.active);

  const exportCsv = () =>
    exporter.mutate(
      { key, query },
      {
        onSuccess: ({ blob, fileName }) => saveBlob(blob, fileName),
        onError: () => toast.error(t('errors.network')),
      },
    );

  const lookup = (field: 'partyId' | 'costCenterId', entity: string, label: string) => (
    <FormField label={label} className="w-60">
      {(p) => (
        <LookupInput
          id={p.id}
          value={q[field] ?? null}
          title={titles[field] ?? null}
          search={(text) => search(entity, text)}
          onChange={(value, option) => {
            put({ [field]: value ?? undefined });
            setTitles((x) => ({ ...x, [field]: option?.title ?? null }));
          }}
          labels={labels}
          describedBy={p['aria-describedby']}
        />
      )}
    </FormField>
  );
  const date = (field: 'from' | 'to' | 'asOf', label: string, fallback?: string) => (
    <FormField label={label} className="w-40">
      {(p) => (
        <Input
          {...p}
          type="date"
          value={q[field] ?? fallback ?? ''}
          onChange={(e) => put({ [field]: e.target.value || undefined })}
        />
      )}
    </FormField>
  );
  const accountSelect = (
    filter: (a: (typeof pickable)[number]) => boolean,
    allLabel: string | null,
  ) => (
    <FormField label={t('acc.reports.account')} className="w-72">
      {(p) => (
        <NativeSelect
          {...p}
          value={q.accountId ?? ''}
          onChange={(e) => put({ accountId: e.target.value || undefined })}
        >
          <option value="">{allLabel ?? t('acc.reports.chooseAccountOption')}</option>
          {pickable.filter(filter).map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} {accountName(a)}
            </option>
          ))}
        </NativeSelect>
      )}
    </FormField>
  );

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('acc.reports.title')}
        description={t('acc.reports.description')}
        actions={
          <div className="flex gap-2 print:hidden">
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              {t('acc.reports.print')}
            </Button>
            {canExport ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!report.data || exporter.isPending}
                onClick={exportCsv}
              >
                {t('acc.reports.csv')}
              </Button>
            ) : null}
          </div>
        }
      />
      <form
        className="flex flex-wrap items-end gap-3 rounded-card border p-3 print:hidden"
        aria-label={t('acc.reports.options')}
        onSubmit={(e) => e.preventDefault()}
      >
        <FormField label={t('acc.reports.report')} className="w-60">
          {(p) => (
            <NativeSelect
              {...p}
              value={key}
              onChange={(e) => setKey(e.target.value as AccountingReportKey)}
            >
              {GROUPS.map((g) => (
                <optgroup key={g.key} label={t(`acc.reports.group.${g.key}`)}>
                  {g.reports.map((r) => (
                    <option key={r} value={r}>
                      {t(`acc.reports.kind.${KIND_KEY[r]}`)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </NativeSelect>
          )}
        </FormField>
        {has('period') || has('fiscalYear') ? (
          <FormField label={t('acc.reports.fiscalYear')} className="w-40">
            {(p) => (
              <NativeSelect
                {...p}
                value={q.from || q.to ? '' : (fiscalYearId ?? '')}
                onChange={(e) =>
                  put({ fiscalYearId: e.target.value || undefined, from: undefined, to: undefined })
                }
              >
                <option value="">{t('acc.reports.customDates')}</option>
                {(years.data ?? []).map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        ) : null}
        {has('period') ? (
          <>
            {date('from', t('acc.reports.from'))}
            {date('to', t('acc.reports.to'))}
          </>
        ) : null}
        {has('range') ? (
          <>
            {date('from', t('acc.reports.from'), today)}
            {date('to', t('acc.reports.to'), q.from ?? today)}
          </>
        ) : null}
        {has('to') ? date('to', t('acc.reports.upTo')) : null}
        {has('asOf') ? date('asOf', t('acc.reports.asOf'), today) : null}
        {has('account') && key === 'general_ledger' ? accountSelect(() => true, null) : null}
        {has('account') && key === 'party_ledger'
          ? accountSelect((a) => !a.isGroup && a.control !== 'none', t('acc.reports.allAccounts'))
          : null}
        {has('cashAccount')
          ? accountSelect((a) => !a.isGroup && a.cashBank === 'cash', t('acc.reports.allCash'))
          : null}
        {has('bankAccount')
          ? accountSelect((a) => !a.isGroup && a.cashBank === 'bank', t('acc.reports.allBanks'))
          : null}
        {has('party') ? lookup('partyId', 'core_admin.party', t('acc.reports.party')) : null}
        {has('costCenter')
          ? lookup('costCenterId', 'core_admin.cost_center', t('acc.reports.costCenter'))
          : null}
        {has('nature') ? (
          <FormField label={t('acc.reports.nature')} className="w-44">
            {(p) => (
              <NativeSelect
                {...p}
                value={q.nature ?? 'receivable'}
                onChange={(e) => put({ nature: e.target.value as 'receivable' | 'payable' })}
              >
                <option value="receivable">{t('acc.reports.receivable')}</option>
                <option value="payable">{t('acc.reports.payable')}</option>
              </NativeSelect>
            )}
          </FormField>
        ) : null}
        {has('showZero') ? (
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <Checkbox
              checked={q.showZero === true}
              onCheckedChange={(v) => put({ showZero: v === true })}
            />
            {t('acc.reports.showZero')}
          </label>
        ) : null}
        {has('groupsOnly') ? (
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <Checkbox
              checked={q.groupsOnly === true}
              onCheckedChange={(v) => put({ groupsOnly: v === true })}
            />
            {t('acc.reports.groupsOnly')}
          </label>
        ) : null}
      </form>

      <h2 className="hidden text-lg font-semibold print:block">
        {t(`acc.reports.kind.${KIND_KEY[key]}`)}
      </h2>
      {needs ? (
        <EmptyState title={needs} description={t('acc.reports.chooseHint')} />
      ) : (
        <QueryState
          isPending={report.isPending}
          error={report.error}
          onRetry={() => void report.refetch()}
        >
          {report.data && report.data.report === key ? <ReportView report={report.data} /> : null}
        </QueryState>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- report bodies

function Money({ value, negative }: { value: string; negative?: boolean }) {
  const { locale } = useI18n();
  return <MoneyText amount={value} locale={locale} highlightNegative={negative ?? false} />;
}

/** A debit-positive balance as "1,000.00 Dr" / "250.00 Cr". */
function Balance({ value }: { value: string }) {
  const { t } = useI18n();
  const credit = value.startsWith('-');
  const abs = credit ? value.slice(1) : value;
  return (
    <span className="whitespace-nowrap">
      <Money value={abs} />{' '}
      <span className="text-xs text-muted-foreground">
        {/^0(\.0+)?$/.test(abs) ? '' : credit ? t('acc.reports.cr') : t('acc.reports.dr')}
      </span>
    </span>
  );
}

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div
      className="relative overflow-x-auto rounded-card border"
      role="region"
      aria-label={label}
      // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable);
      // report tables often hold no focusable cell to scroll them with.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
    >
      {/* Only this focusable region scrolls (the table's own container would trap keyboard users). */}
      <Table containerClassName="overflow-visible">{children}</Table>
    </div>
  );
}

function Empty() {
  const { t } = useI18n();
  return <EmptyState title={t('acc.reports.empty')} description={t('acc.reports.emptyHint')} />;
}

function Indent({ depth, bold, children }: { depth: number; bold?: boolean; children: ReactNode }) {
  return (
    <span
      className={bold ? 'font-semibold' : ''}
      style={{ paddingInlineStart: `${depth * 1.25}rem` }}
    >
      {children}
    </span>
  );
}

function ReportView({ report: r }: { report: AccountingReport }) {
  const { t, locale } = useI18n();
  const name = (x: { name: string; nameBn?: string | null }) =>
    locale === 'bn' && x.nameBn ? x.nameBn : x.name;
  const title = t(`acc.reports.kind.${KIND_KEY[r.report]}`);

  switch (r.report) {
    case 'general_ledger':
    case 'party_ledger':
    case 'cash_book':
    case 'bank_book': {
      const many = r.accounts.length > 1;
      return (
        <div className="flex flex-col gap-2">
          {r.truncated ? (
            <InlineAlert tone="warning">{t('acc.reports.truncated')}</InlineAlert>
          ) : null}
          {r.rows.length === 0 && r.opening === '0.00' ? (
            <Empty />
          ) : (
            <Frame label={title}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('acc.reports.date')}</TableHead>
                  <TableHead scope="col">{t('acc.reports.voucher')}</TableHead>
                  {many ? <TableHead scope="col">{t('acc.reports.account')}</TableHead> : null}
                  <TableHead scope="col">{t('acc.reports.particulars')}</TableHead>
                  <TableHead scope="col" className="hidden lg:table-cell">
                    {t('acc.reports.narration')}
                  </TableHead>
                  <TableHead scope="col" className={num}>
                    {t('acc.reports.debit')}
                  </TableHead>
                  <TableHead scope="col" className={num}>
                    {t('acc.reports.credit')}
                  </TableHead>
                  <TableHead scope="col" className={num}>
                    {t('acc.reports.balance')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell colSpan={many ? 5 : 4} className="font-medium">
                    {t('acc.reports.opening')}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell" />
                  <TableCell className={num}>
                    <Balance value={r.opening} />
                  </TableCell>
                </TableRow>
                {r.rows.map((x) => (
                  <TableRow key={x.ledgerEntryId}>
                    <TableCell className="whitespace-nowrap">
                      <DateText value={x.date} locale={locale} mode="date" />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Link
                        className="underline-offset-2 hover:underline"
                        href={`/e/accounting/voucher/${x.voucherId}`}
                      >
                        {x.docNo}
                      </Link>
                    </TableCell>
                    {many ? (
                      <TableCell>
                        {x.accountCode} {x.accountName}
                      </TableCell>
                    ) : null}
                    <TableCell>
                      {x.particulars}
                      {x.partyName && r.report !== 'party_ledger' ? (
                        <span className="block text-xs text-muted-foreground">{x.partyName}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden max-w-80 truncate lg:table-cell">
                      {x.narration}
                    </TableCell>
                    <TableCell className={num}>
                      {x.debit !== '0.00' ? <Money value={x.debit} /> : null}
                    </TableCell>
                    <TableCell className={num}>
                      {x.credit !== '0.00' ? <Money value={x.credit} /> : null}
                    </TableCell>
                    <TableCell className={num}>
                      <Balance value={x.balance} />
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-semibold">
                  <TableCell colSpan={many ? 4 : 3}>{t('acc.reports.closing')}</TableCell>
                  <TableCell className="hidden lg:table-cell" />
                  <TableCell className={num}>
                    <Money value={r.totals.debit} />
                  </TableCell>
                  <TableCell className={num}>
                    <Money value={r.totals.credit} />
                  </TableCell>
                  <TableCell className={num}>
                    <Balance value={r.closing} />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Frame>
          )}
        </div>
      );
    }
    case 'day_book':
      return r.vouchers.length === 0 ? (
        <Empty />
      ) : (
        <Frame label={title}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('acc.reports.date')}</TableHead>
              <TableHead scope="col">{t('acc.reports.voucher')}</TableHead>
              <TableHead scope="col">{t('acc.reports.account')}</TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.debit')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.credit')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.vouchers.flatMap((v) =>
              v.lines.map((l, i) => (
                <TableRow key={`${v.voucherId}-${i}`} className={i === 0 ? 'border-t-2' : ''}>
                  <TableCell className="whitespace-nowrap">
                    {i === 0 ? <DateText value={v.date} locale={locale} mode="date" /> : null}
                  </TableCell>
                  <TableCell>
                    {i === 0 ? (
                      <>
                        {v.docNo}
                        {v.narration ? (
                          <span className="block text-xs text-muted-foreground">{v.narration}</span>
                        ) : null}
                      </>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <span className={l.credit !== '0.00' ? 'ps-6' : ''}>
                      {l.accountCode} {l.accountName}
                    </span>
                    {l.partyName ? (
                      <span className="block text-xs text-muted-foreground">{l.partyName}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className={num}>
                    {l.debit !== '0.00' ? <Money value={l.debit} /> : null}
                  </TableCell>
                  <TableCell className={num}>
                    {l.credit !== '0.00' ? <Money value={l.credit} /> : null}
                  </TableCell>
                </TableRow>
              )),
            )}
            <TableRow className="font-semibold">
              <TableCell colSpan={3}>{t('acc.reports.total')}</TableCell>
              <TableCell className={num}>
                <Money value={r.totals.debit} />
              </TableCell>
              <TableCell className={num}>
                <Money value={r.totals.credit} />
              </TableCell>
            </TableRow>
          </TableBody>
        </Frame>
      );
    case 'trial_balance':
      return r.rows.length === 0 ? (
        <Empty />
      ) : (
        <Frame label={title}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('acc.reports.account')}</TableHead>
              <TableHead scope="col" className={`${num} hidden md:table-cell`}>
                {t('acc.reports.openingDr')}
              </TableHead>
              <TableHead scope="col" className={`${num} hidden md:table-cell`}>
                {t('acc.reports.openingCr')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.debit')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.credit')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.closingDr')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.closingCr')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.rows.map((x) => (
              <TableRow key={x.id}>
                <TableCell>
                  <Indent depth={x.depth} bold={x.isGroup}>
                    {x.code} {name(x)}
                  </Indent>
                </TableCell>
                {(
                  [
                    'openingDebit',
                    'openingCredit',
                    'debit',
                    'credit',
                    'closingDebit',
                    'closingCredit',
                  ] as const
                ).map((k) => (
                  <TableCell
                    key={k}
                    className={`${num} ${k.startsWith('opening') ? 'hidden md:table-cell' : ''} ${x.isGroup ? 'font-semibold' : ''}`}
                  >
                    {x[k] !== '0.00' ? <Money value={x[k]} /> : null}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            <TableRow className="font-semibold">
              <TableCell>{t('acc.reports.total')}</TableCell>
              {(
                [
                  'openingDebit',
                  'openingCredit',
                  'debit',
                  'credit',
                  'closingDebit',
                  'closingCredit',
                ] as const
              ).map((k) => (
                <TableCell
                  key={k}
                  className={`${num} ${k.startsWith('opening') ? 'hidden md:table-cell' : ''}`}
                >
                  <Money value={r.totals[k]} />
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Frame>
      );
    case 'profit_loss':
      return (
        <div className="flex flex-col gap-3">
          <Statement
            title={t('acc.reports.income')}
            section={r.income}
            totalLabel={t('acc.reports.totalIncome')}
          />
          <Statement
            title={t('acc.reports.expense')}
            section={r.expense}
            totalLabel={t('acc.reports.totalExpense')}
          />
          <SummaryLine label={t('acc.reports.netProfit')} value={r.netProfit} />
        </div>
      );
    case 'balance_sheet':
      return (
        <div className="flex flex-col gap-3">
          {r.difference === '0.00' ? (
            <InlineAlert tone="success">{t('acc.reports.balanced')}</InlineAlert>
          ) : (
            <InlineAlert tone="danger">
              {t('acc.reports.unbalanced', { amount: r.difference })}
            </InlineAlert>
          )}
          <Statement
            title={t('acc.reports.assets')}
            section={r.assets}
            totalLabel={t('acc.reports.totalAssets')}
          />
          <Statement
            title={t('acc.reports.liabilities')}
            section={r.liabilities}
            totalLabel={t('acc.reports.totalLiabilities')}
          />
          <Statement
            title={t('acc.reports.equity')}
            section={r.equity}
            totalLabel={t('acc.reports.totalEquity')}
            extra={{ label: t('acc.reports.unclosedProfit'), value: r.unclosedProfit }}
            total={r.totalEquity}
          />
          <SummaryLine
            label={t('acc.reports.liabilitiesAndEquity')}
            value={r.totalLiabilitiesAndEquity}
          />
        </div>
      );
    case 'cash_flow':
      return (
        <div className="flex flex-col gap-3">
          {(['operating', 'investing', 'financing'] as const).map((s) => (
            <Frame key={s} label={t(`acc.reports.cf.${s}`)}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t(`acc.reports.cf.${s}`)}</TableHead>
                  <TableHead scope="col" className={num}>
                    {t('acc.reports.amount')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s === 'operating' ? (
                  <TableRow>
                    <TableCell>{t('acc.reports.netProfit')}</TableCell>
                    <TableCell className={num}>
                      <Money value={r.netProfit} negative />
                    </TableCell>
                  </TableRow>
                ) : null}
                {r[s].items.map((x) => (
                  <TableRow key={x.accountId}>
                    <TableCell>
                      {t('acc.reports.cf.changeIn', { account: `${x.code} ${name(x)}` })}
                    </TableCell>
                    <TableCell className={num}>
                      <Money value={x.amount} negative />
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-semibold">
                  <TableCell>{t(`acc.reports.cf.net.${s}`)}</TableCell>
                  <TableCell className={num}>
                    <Money value={r[s].total} negative />
                  </TableCell>
                </TableRow>
              </TableBody>
            </Frame>
          ))}
          <SummaryLine label={t('acc.reports.cf.netChange')} value={r.netChange} />
          <SummaryLine label={t('acc.reports.cf.opening')} value={r.openingCash} />
          <SummaryLine label={t('acc.reports.cf.closing')} value={r.closingCash} />
          {r.difference !== '0.00' ? (
            <InlineAlert tone="danger">
              {t('acc.reports.cf.difference', { amount: r.difference })}
            </InlineAlert>
          ) : null}
        </div>
      );
    case 'aging':
      return r.rows.length === 0 ? (
        <Empty />
      ) : (
        <Frame label={title}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('acc.reports.party')}</TableHead>
              {AGING_BUCKET_KEYS.map((b) => (
                <TableHead key={b} scope="col" className={num}>
                  {t(`acc.reports.bucket.${BUCKET_KEY[b]}`)}
                </TableHead>
              ))}
              <TableHead scope="col" className={`${num} hidden md:table-cell`}>
                {t('acc.reports.advance')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.total')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.rows.map((x) => (
              <TableRow key={x.partyId}>
                <TableCell>{x.partyName}</TableCell>
                {AGING_BUCKET_KEYS.map((b) => (
                  <TableCell key={b} className={num}>
                    {x.buckets[b] !== '0.00' ? <Money value={x.buckets[b]} /> : null}
                  </TableCell>
                ))}
                <TableCell className={`${num} hidden md:table-cell`}>
                  {x.unapplied !== '0.00' ? <Money value={x.unapplied} negative /> : null}
                </TableCell>
                <TableCell className={`${num} font-medium`}>
                  <Money value={x.total} negative />
                </TableCell>
              </TableRow>
            ))}
            <TableRow className="font-semibold">
              <TableCell>{t('acc.reports.total')}</TableCell>
              {AGING_BUCKET_KEYS.map((b) => (
                <TableCell key={b} className={num}>
                  <Money value={r.totals.buckets[b]} />
                </TableCell>
              ))}
              <TableCell className={`${num} hidden md:table-cell`}>
                <Money value={r.totals.unapplied} />
              </TableCell>
              <TableCell className={num}>
                <Money value={r.totals.total} />
              </TableCell>
            </TableRow>
          </TableBody>
        </Frame>
      );
    case 'cost_center':
      return r.rows.length === 0 ? (
        <Empty />
      ) : (
        <Frame label={title}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('acc.reports.costCenter')}</TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.income')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.expense')}
              </TableHead>
              <TableHead scope="col" className={num}>
                {t('acc.reports.net')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.rows.map((x) => (
              <TableRow key={x.costCenterId ?? 'none'}>
                <TableCell>
                  {x.code ? `${x.code} ${x.name ?? ''}` : t('acc.reports.unallocated')}
                </TableCell>
                <TableCell className={num}>
                  <Money value={x.income} />
                </TableCell>
                <TableCell className={num}>
                  <Money value={x.expense} />
                </TableCell>
                <TableCell className={num}>
                  <Money value={x.net} negative />
                </TableCell>
              </TableRow>
            ))}
            <TableRow className="font-semibold">
              <TableCell>{t('acc.reports.total')}</TableCell>
              <TableCell className={num}>
                <Money value={r.totals.income} />
              </TableCell>
              <TableCell className={num}>
                <Money value={r.totals.expense} />
              </TableCell>
              <TableCell className={num}>
                <Money value={r.totals.net} negative />
              </TableCell>
            </TableRow>
          </TableBody>
        </Frame>
      );
    case 'budget_vs_actual':
      return !r.budget ? (
        <EmptyState title={t('acc.reports.noBudget')} description={t('acc.reports.noBudgetHint')} />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {t('acc.reports.budgetOf', { name: r.budget.name, year: r.budget.fiscalYear })}
          </p>
          <Frame label={title}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t('acc.reports.account')}</TableHead>
                <TableHead scope="col" className={`${num} hidden md:table-cell`}>
                  {t('acc.reports.annual')}
                </TableHead>
                <TableHead scope="col" className={num}>
                  {t('acc.reports.budgetToDate')}
                </TableHead>
                <TableHead scope="col" className={num}>
                  {t('acc.reports.actual')}
                </TableHead>
                <TableHead scope="col" className={num}>
                  {t('acc.reports.variance')}
                </TableHead>
                <TableHead scope="col" className={`${num} hidden md:table-cell`}>
                  {t('acc.reports.used')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((x, i) => (
                <TableRow key={`${x.accountId}-${i}`}>
                  <TableCell>
                    {x.code} {name(x)}
                    {x.costCenterName ? (
                      <span className="block text-xs text-muted-foreground">
                        {x.costCenterName}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className={`${num} hidden md:table-cell`}>
                    <Money value={x.annual} />
                  </TableCell>
                  <TableCell className={num}>
                    <Money value={x.budget} />
                  </TableCell>
                  <TableCell className={num}>
                    <Money value={x.actual} />
                  </TableCell>
                  <TableCell className={num}>
                    <Money value={x.variance} negative />
                  </TableCell>
                  <TableCell className={`${num} hidden md:table-cell`}>
                    {x.usedPercent === null ? '—' : `${x.usedPercent}%`}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-semibold">
                <TableCell>{t('acc.reports.total')}</TableCell>
                <TableCell className={`${num} hidden md:table-cell`}>
                  <Money value={r.totals.annual} />
                </TableCell>
                <TableCell className={num}>
                  <Money value={r.totals.budget} />
                </TableCell>
                <TableCell className={num}>
                  <Money value={r.totals.actual} />
                </TableCell>
                <TableCell className={num}>
                  <Money value={r.totals.variance} negative />
                </TableCell>
                <TableCell className="hidden md:table-cell" />
              </TableRow>
            </TableBody>
          </Frame>
        </div>
      );
  }
}

function Statement({
  title,
  section,
  totalLabel,
  extra,
  total,
}: {
  title: string;
  section: {
    rows: {
      id: string;
      code: string;
      name: string;
      nameBn: string | null;
      isGroup: boolean;
      depth: number;
      amount: string;
    }[];
    total: string;
  };
  totalLabel: string;
  extra?: { label: string; value: string };
  total?: string;
}) {
  const { t, locale } = useI18n();
  return (
    <Frame label={title}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{title}</TableHead>
          <TableHead scope="col" className={num}>
            {t('acc.reports.amount')}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {section.rows.map((x) => (
          <TableRow key={x.id}>
            <TableCell>
              <Indent depth={x.depth} bold={x.isGroup}>
                {x.code} {locale === 'bn' && x.nameBn ? x.nameBn : x.name}
              </Indent>
            </TableCell>
            <TableCell className={`${num} ${x.isGroup ? 'font-semibold' : ''}`}>
              <Money value={x.amount} negative />
            </TableCell>
          </TableRow>
        ))}
        {extra ? (
          <TableRow>
            <TableCell>{extra.label}</TableCell>
            <TableCell className={num}>
              <Money value={extra.value} negative />
            </TableCell>
          </TableRow>
        ) : null}
        <TableRow className="font-semibold">
          <TableCell>{totalLabel}</TableCell>
          <TableCell className={num}>
            <Money value={total ?? section.total} negative />
          </TableCell>
        </TableRow>
      </TableBody>
    </Frame>
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-card border bg-muted/40 px-4 py-3 font-semibold">
      <span>{label}</span>
      <span className="tabular-nums">
        <Money value={value} negative />
      </span>
    </div>
  );
}
