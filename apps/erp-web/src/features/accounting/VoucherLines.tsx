'use client';
// `acc.VoucherLines` — the coded lines grid of the voucher form (wireframe acc-voucher-entry.md,
// P4-03). Spreadsheet-like and keyboard-only: Tab/Shift+Tab across cells; the account cell
// searches by code or name (EN/BN), groups are shown but not pickable; typing a debit clears the
// credit (and the other way round); `=` (or F9) in an amount fills the difference; Enter on the
// last cell starts the next line; Ctrl+D duplicates, Ctrl+Delete deletes (undo), Alt+↑/↓ moves;
// Ctrl+S saves the draft, Ctrl+Enter submits. Pasting rows from a spreadsheet fills lines
// (code, [party, cost centre,] debit, credit). The server re-checks everything when saving,
// submitting and posting; this grid only makes entry fast and the balance visible.
import {
  useAccountPicker,
  useBudgetCheck,
  useLookupSearch,
  useMetaBootstrap,
} from '@nexus/api-client';
import {
  type AccountPickerItem,
  type BudgetCheckRequest,
  Decimal,
  toMoneyString,
} from '@nexus/contracts';
import { formatMoney } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  cn,
  InlineAlert,
  Input,
  LookupInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  type RegisteredComponentProps,
  toastWithUndo,
} from '@nexus/ui';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useFormLabels } from '../metadata/labels';

export interface VoucherLine {
  id?: string;
  account_id: string;
  party_id?: string | null;
  cost_center_id?: string | null;
  debit?: string | null;
  credit?: string | null;
  narration?: string | null;
  cheque_no?: string | null;
  cheque_date?: string | null;
}

const MONEY = /^\d{0,16}(\.\d{0,2})?$/;
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
/** Entry accepts Bangla digits too (wireframe §6). */
const normaliseDigits = (v: string) => v.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
const dec = (v: string | null | undefined) => {
  const s = (v ?? '').trim();
  return s && MONEY.test(s) && s !== '.' ? new Decimal(s) : new Decimal(0);
};

/** Debit − credit over the lines. */
export function difference(lines: readonly VoucherLine[]): Decimal {
  return lines.reduce((d, l) => d.plus(dec(l.debit)).minus(dec(l.credit)), new Decimal(0));
}

/**
 * What `=` puts in a line's amount cell to balance the voucher: the amount (and side) that
 * makes debits equal credits with this line's own amount ignored.
 */
export function balancingAmount(
  lines: readonly VoucherLine[],
  index: number,
): { side: 'debit' | 'credit'; amount: string } | null {
  const others = difference(lines.filter((_, i) => i !== index));
  if (others.isZero()) return null;
  return others.isNegative()
    ? { side: 'debit', amount: toMoneyString(others.abs()) }
    : { side: 'credit', amount: toMoneyString(others) };
}

/** Rows pasted from a spreadsheet: code, [party, cost centre,] debit, credit. */
export function parsePasted(
  text: string,
): { code: string; party?: string; costCenter?: string; debit: string; credit: string }[] {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((row) => row.split('\t').map((c) => c.trim()))
    .filter((cols) => cols.some(Boolean))
    .map((cols) => {
      const amount = (v: string | undefined) => normaliseDigits((v ?? '').replace(/,/g, ''));
      if (cols.length >= 5)
        return {
          code: cols[0]!,
          party: cols[1] || undefined,
          costCenter: cols[2] || undefined,
          debit: amount(cols[3]),
          credit: amount(cols[4]),
        };
      return { code: cols[0]!, debit: amount(cols[1]), credit: amount(cols[2]) };
    }) as { code: string; party?: string; costCenter?: string; debit: string; credit: string }[];
}

const blank = (): VoucherLine => ({ account_id: '', debit: '', credit: '' });

export function VoucherLines({
  record,
  onChange,
  readOnly,
  titles = {},
  errors = {},
}: RegisteredComponentProps) {
  const { t, locale } = useI18n();
  const labels = useFormLabels();
  const search = useLookupSearch();
  const picker = useAccountPicker();
  const accounts = useMemo(() => picker.data ?? [], [picker.data]);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const lines = useMemo(
    () => (Array.isArray(record['lines']) ? (record['lines'] as VoucherLine[]) : []),
    [record],
  );
  const [active, setActive] = useState(0);
  const [localTitles, setLocalTitles] = useState<Record<string, string>>({});
  const [pasteProblems, setPasteProblems] = useState<string[]>([]);
  const gridRef = useRef<HTMLTableElement>(null);
  const id = useId();
  const digits = locale === 'bn' && readOnly ? 'beng' : 'latn';
  const show = (v: string | null | undefined) =>
    dec(v).isZero() ? '' : formatMoney(toMoneyString(dec(v)), { locale, digits, symbol: false });

  // Ctrl+Enter submits the voucher from anywhere on its page (wireframe §4).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        const submit = document.querySelector<HTMLButtonElement>('[data-transition="submit"]');
        if (submit) {
          e.preventDefault();
          submit.click();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const set = (next: VoucherLine[]) => onChange({ lines: next });
  const update = (i: number, patch: Partial<VoucherLine>) => {
    if (i >= lines.length) {
      if (!patch.account_id) return;
      set([...lines, { ...blank(), ...patch }]);
      return;
    }
    set(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  };
  const focusCell = (row: number, col: string) =>
    requestAnimationFrame(() =>
      gridRef.current?.querySelector<HTMLElement>(`[data-cell="${row}:${col}"]`)?.focus(),
    );

  const totalDebit = lines.reduce((s, l) => s.plus(dec(l.debit)), new Decimal(0));
  const totalCredit = lines.reduce((s, l) => s.plus(dec(l.credit)), new Decimal(0));
  const diff = totalDebit.minus(totalCredit);
  const titleOf = (field: string, value: string | null | undefined) =>
    value ? (localTitles[`${field}:${value}`] ?? titles[`lines.${field}`]?.[value] ?? null) : null;
  const accountLabel = (a: AccountPickerItem | undefined) =>
    a ? `${a.code} ${locale === 'bn' && a.nameBn ? a.nameBn : a.name}` : '';

  const remove = (i: number) => {
    const before = lines;
    set(lines.filter((_, j) => j !== i));
    toastWithUndo(t('acc.lines.deleted', { n: i + 1 }), {
      undoLabel: t('acc.lines.undo'),
      onUndo: () => set(before),
    });
  };
  const move = (i: number, dir: -1 | 1) => {
    const to = i + dir;
    if (to < 0 || to >= lines.length) return;
    const next = [...lines];
    [next[i], next[to]] = [next[to]!, next[i]!];
    set(next);
    setActive(to);
  };
  const duplicate = (i: number) => {
    const copy = { ...lines[i]! };
    delete copy.id;
    set([...lines.slice(0, i + 1), copy, ...lines.slice(i + 1)]);
  };
  const insertAbove = (i: number) =>
    set([...lines.slice(0, i), blankPlaceholder(), ...lines.slice(i)]);
  // An inserted line needs an account before it counts; keep it until one is picked.
  const blankPlaceholder = (): VoucherLine => ({ account_id: '', debit: '', credit: '' });
  const balance = (i: number) => {
    const b = balancingAmount(lines, i);
    if (!b) return;
    update(
      i,
      b.side === 'debit' ? { debit: b.amount, credit: '' } : { credit: b.amount, debit: '' },
    );
  };

  const rowKeys = (e: KeyboardEvent, i: number) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      (e.currentTarget as HTMLElement).closest('form')?.requestSubmit();
    } else if (i < lines.length && mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      duplicate(i);
    } else if (i < lines.length && mod && e.key === 'Delete') {
      e.preventDefault();
      remove(i);
    } else if (i < lines.length && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      move(i, e.key === 'ArrowUp' ? -1 : 1);
    } else if (i < lines.length && e.key === 'F9') {
      e.preventDefault();
      balance(i);
    }
  };

  const onPaste = async (text: string, at: number) => {
    const rows = parsePasted(text);
    if (rows.length < 2 && !text.includes('\t')) return false;
    const problems: string[] = [];
    const resolved: VoucherLine[] = [];
    for (const [n, r] of rows.entries()) {
      const a = accounts.find((x) => x.code === r.code);
      if (!a || a.isGroup) problems.push(t('acc.lines.pasteUnknown', { n: n + 1, code: r.code }));
      const lookup = async (entity: string, q?: string) => {
        if (!q) return null;
        const hit = (await search(entity, q))[0];
        if (hit)
          setLocalTitles((m) => ({
            ...m,
            [`${entity === 'core_admin.party' ? 'party_id' : 'cost_center_id'}:${hit.id}`]:
              hit.title,
          }));
        return hit?.id ?? null;
      };
      resolved.push({
        account_id: a && !a.isGroup ? a.id : '',
        party_id: await lookup('core_admin.party', r.party),
        cost_center_id: await lookup('core_admin.cost_center', r.costCenter),
        debit: MONEY.test(r.debit) ? r.debit : '',
        credit: MONEY.test(r.credit) ? r.credit : '',
      });
    }
    setPasteProblems(problems);
    set([...lines.slice(0, at), ...resolved, ...lines.slice(at)]);
    return true;
  };

  if (readOnly) {
    return (
      <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2">
        <h3 id={`${id}-h`} className="text-sm font-semibold">
          {t('acc.lines.title')}
        </h3>
        <div className="relative hidden overflow-x-auto rounded-card border md:block">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-start">
              <tr>
                <th scope="col" className="px-2 py-1.5 text-start">
                  #
                </th>
                <th scope="col" className="px-2 py-1.5 text-start">
                  {t('acc.lines.account')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-start">
                  {t('acc.lines.party')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-start">
                  {t('acc.lines.costCenter')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end">
                  {t('acc.lines.debit')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-end">
                  {t('acc.lines.credit')}
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.id ?? i} className="border-t">
                  <td className="px-2 py-1.5 tabular-nums">{i + 1}</td>
                  <td className="px-2 py-1.5">
                    {accountLabel(byId.get(l.account_id)) ||
                      titles['lines.account_id']?.[l.account_id]}
                    {l.narration ? (
                      <span className="block text-xs text-muted-foreground">{l.narration}</span>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">{titleOf('party_id', l.party_id) ?? '—'}</td>
                  <td className="px-2 py-1.5">
                    {titleOf('cost_center_id', l.cost_center_id) ?? '—'}
                  </td>
                  <td className="px-2 py-1.5 text-end tabular-nums">{show(l.debit)}</td>
                  <td className="px-2 py-1.5 text-end tabular-nums">{show(l.credit)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t font-semibold">
                <td colSpan={4} className="px-2 py-1.5 text-end">
                  {t('acc.lines.totals')}
                </td>
                <td className="px-2 py-1.5 text-end tabular-nums">
                  {show(toMoneyString(totalDebit))}
                </td>
                <td className="px-2 py-1.5 text-end tabular-nums">
                  {show(toMoneyString(totalCredit))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        {/* Phone: view and approve only — lines as cards. */}
        <ul className="flex flex-col gap-2 md:hidden">
          {lines.map((l, i) => (
            <li key={l.id ?? i} className="rounded-card border p-2 text-sm">
              <div className="font-medium">
                {accountLabel(byId.get(l.account_id)) || titles['lines.account_id']?.[l.account_id]}
              </div>
              <div className="flex justify-between tabular-nums">
                <span>{dec(l.debit).isZero() ? t('acc.lines.credit') : t('acc.lines.debit')}</span>
                <span>{show(dec(l.debit).isZero() ? l.credit : l.debit)}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  const rows = [...lines, blank()];
  const activeLine = lines[active];
  const activeAccount = activeLine ? byId.get(activeLine.account_id) : undefined;
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${id}-h`} className="text-sm font-semibold">
          {t('acc.lines.title')}
        </h3>
        <p id={`${id}-keys`} className="text-xs text-muted-foreground">
          {t('acc.lines.keys')}
        </p>
      </div>
      <div className="relative overflow-x-auto rounded-card border">
        <table
          ref={gridRef}
          className="w-full min-w-[56rem] text-sm"
          aria-describedby={`${id}-keys`}
        >
          <thead className="bg-muted/50">
            <tr>
              <th scope="col" className="sticky start-0 w-8 bg-muted/50 px-2 py-1.5 text-start">
                #
              </th>
              <th scope="col" className="w-[30%] px-2 py-1.5 text-start">
                {t('acc.lines.account')}
              </th>
              <th scope="col" className="px-2 py-1.5 text-start">
                {t('acc.lines.party')}
              </th>
              <th scope="col" className="px-2 py-1.5 text-start">
                {t('acc.lines.costCenter')}
              </th>
              <th scope="col" className="w-36 px-2 py-1.5 text-end">
                {t('acc.lines.debit')}
              </th>
              <th scope="col" className="w-36 px-2 py-1.5 text-end">
                {t('acc.lines.credit')}
              </th>
              <th scope="col" className="w-10 px-2 py-1.5">
                <span className="sr-only">{t('acc.lines.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => {
              const isNew = i === lines.length;
              const n = i + 1;
              const err = (f: string) => errors[`lines[${i}].${f}`];
              const account = byId.get(l.account_id);
              return (
                <tr
                  key={l.id ?? `row-${i}`}
                  className={cn('border-t align-top', i === active && !isNew && 'bg-primary/5')}
                  onFocusCapture={() => !isNew && setActive(i)}
                  onKeyDown={(e) => rowKeys(e, i)}
                >
                  <td className="sticky start-0 bg-background px-2 py-1.5 tabular-nums text-muted-foreground">
                    {isNew ? '' : n}
                  </td>
                  <td className="px-1 py-1">
                    <AccountCell
                      cellId={`${i}:account`}
                      label={t('acc.lines.accountN', { n })}
                      accounts={accounts}
                      value={account}
                      text={accountLabel(account)}
                      error={err('account_id')}
                      onPick={(a) => {
                        update(i, { account_id: a.id });
                        focusCell(i, 'party');
                      }}
                      onPaste={(text) => onPaste(text, i)}
                    />
                  </td>
                  <td className="px-1 py-1" data-cell-wrap={`${i}:party`}>
                    {isNew ? null : (
                      <div data-cell={`${i}:party`} tabIndex={-1}>
                        <label htmlFor={`${id}-party-${i}`} className="sr-only">
                          {t('acc.lines.partyN', { n })}
                        </label>
                        <LookupInput
                          id={`${id}-party-${i}`}
                          value={l.party_id ?? null}
                          title={titleOf('party_id', l.party_id)}
                          search={(q) => search('core_admin.party', q)}
                          onChange={(v, o) => {
                            if (o && v)
                              setLocalTitles((m) => ({ ...m, [`party_id:${v}`]: o.title }));
                            update(i, { party_id: v });
                          }}
                          labels={labels}
                          invalid={Boolean(err('party_id'))}
                        />
                        {account && account.control !== 'none' && !l.party_id ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {t('acc.lines.partyNeeded')}
                          </p>
                        ) : null}
                        {err('party_id') ? (
                          <p className="text-xs text-danger">{err('party_id')}</p>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td className="px-1 py-1">
                    {isNew ? null : (
                      <>
                        <label htmlFor={`${id}-cc-${i}`} className="sr-only">
                          {t('acc.lines.costCenterN', { n })}
                        </label>
                        <LookupInput
                          id={`${id}-cc-${i}`}
                          value={l.cost_center_id ?? null}
                          title={titleOf('cost_center_id', l.cost_center_id)}
                          search={(q) => search('core_admin.cost_center', q)}
                          onChange={(v, o) => {
                            if (o && v)
                              setLocalTitles((m) => ({ ...m, [`cost_center_id:${v}`]: o.title }));
                            update(i, { cost_center_id: v });
                          }}
                          labels={labels}
                          invalid={Boolean(err('cost_center_id'))}
                        />
                        {err('cost_center_id') ? (
                          <p className="text-xs text-danger">{err('cost_center_id')}</p>
                        ) : null}
                      </>
                    )}
                  </td>
                  {(['debit', 'credit'] as const).map((side) => (
                    <td key={side} className="px-1 py-1">
                      {isNew ? null : (
                        <>
                          <Input
                            data-cell={`${i}:${side}`}
                            aria-label={t(
                              side === 'debit' ? 'acc.lines.debitN' : 'acc.lines.creditN',
                              { n },
                            )}
                            inputMode="decimal"
                            className="text-end tabular-nums"
                            aria-invalid={err(side) ? true : undefined}
                            value={l[side] ?? ''}
                            onChange={(e) => {
                              const v = normaliseDigits(e.target.value.replace(/,/g, ''));
                              if (!MONEY.test(v)) return;
                              update(
                                i,
                                side === 'debit'
                                  ? { debit: v, ...(v ? { credit: '' } : {}) }
                                  : { credit: v, ...(v ? { debit: '' } : {}) },
                              );
                            }}
                            onKeyDown={(e) => {
                              if (e.key === '=') {
                                e.preventDefault();
                                balance(i);
                              } else if (
                                e.key === 'Enter' &&
                                side === 'credit' &&
                                !e.ctrlKey &&
                                !e.metaKey
                              ) {
                                e.preventDefault();
                                focusCell(i + 1, 'account');
                              }
                            }}
                          />
                          {err(side) ? <p className="text-xs text-danger">{err(side)}</p> : null}
                        </>
                      )}
                    </td>
                  ))}
                  <td className="px-1 py-1">
                    {isNew ? null : (
                      <LineMenu
                        n={n}
                        onDuplicate={() => duplicate(i)}
                        onInsert={() => insertAbove(i)}
                        onDelete={() => remove(i)}
                        onNarration={() => {
                          setActive(i);
                          requestAnimationFrame(() =>
                            document.getElementById(`${id}-narration`)?.focus(),
                          );
                        }}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t font-semibold">
              <td colSpan={4} className="px-2 py-1.5 text-end">
                {t('acc.lines.totals')}
              </td>
              <td className="px-3 py-1.5 text-end tabular-nums" data-testid="total-debit">
                {show(toMoneyString(totalDebit)) || '0.00'}
              </td>
              <td className="px-3 py-1.5 text-end tabular-nums" data-testid="total-credit">
                {show(toMoneyString(totalCredit)) || '0.00'}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
        {lines.length && diff.isZero() && !totalDebit.isZero() ? (
          <Badge variant="secondary">{t('acc.lines.balanced')}</Badge>
        ) : lines.length ? (
          <>
            <Badge variant="outline" className="border-warning text-warning-subtle-foreground">
              {t('acc.lines.difference', {
                amount: formatMoney(toMoneyString(diff.abs()), {
                  locale,
                  digits: 'latn',
                  symbol: false,
                }),
                side: diff.isNegative() ? t('acc.lines.cr') : t('acc.lines.dr'),
              })}
            </Badge>
            {activeLine && !diff.isZero() ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => balance(active)}>
                {t('acc.lines.putOnLine', { n: active + 1 })}
              </Button>
            ) : null}
          </>
        ) : (
          <span className="text-muted-foreground">{t('acc.lines.empty')}</span>
        )}
      </div>
      {pasteProblems.length ? (
        <ul className="text-sm text-danger" role="alert">
          {pasteProblems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {errors['lines'] ? <p className="text-sm text-danger">{errors['lines']}</p> : null}
      {!readOnly ? (
        <BudgetWarning
          date={typeof record['posting_date'] === 'string' ? record['posting_date'] : ''}
          voucherId={typeof record['id'] === 'string' ? record['id'] : null}
          lines={lines}
        />
      ) : null}
      {activeLine ? (
        <div className="grid gap-2 rounded-card border bg-muted/30 p-2 text-sm md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {t('acc.lines.narrationN', { n: active + 1 })}
            </span>
            <Input
              id={`${id}-narration`}
              value={activeLine.narration ?? ''}
              onChange={(e) => update(active, { narration: e.target.value })}
            />
          </label>
          {activeAccount?.cashBank === 'bank' ? (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{t('acc.lines.chequeNo')}</span>
                <Input
                  value={activeLine.cheque_no ?? ''}
                  onChange={(e) => update(active, { cheque_no: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{t('acc.lines.chequeDate')}</span>
                <Input
                  type="date"
                  value={activeLine.cheque_date ?? ''}
                  onChange={(e) => update(active, { cheque_date: e.target.value || null })}
                />
              </label>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function AccountCell({
  cellId,
  label,
  accounts,
  value,
  text,
  error,
  onPick,
  onPaste,
}: {
  cellId: string;
  label: string;
  accounts: readonly AccountPickerItem[];
  value: AccountPickerItem | undefined;
  text: string;
  error: string | undefined;
  onPick: (a: AccountPickerItem) => void;
  onPaste: (text: string) => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const q = (query ?? '').trim().toLowerCase();
  const options = useMemo(() => {
    if (!q) return [];
    return accounts
      .filter(
        (a) =>
          a.active &&
          (a.code.startsWith(q) ||
            a.name.toLowerCase().includes(q) ||
            (a.nameBn ?? '').includes(q)),
      )
      .slice(0, 10);
  }, [accounts, q]);
  const open = query !== null && options.length > 0;
  const pick = (a: AccountPickerItem | undefined) => {
    if (!a || a.isGroup) return;
    onPick(a);
    setQuery(null);
  };
  return (
    <div className="relative">
      <Input
        data-cell={cellId}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${id}-opt-${highlight}` : undefined}
        aria-invalid={error ? true : undefined}
        placeholder={t('acc.lines.accountPlaceholder')}
        value={query ?? text}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlight(0);
        }}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text/plain');
          if (text.includes('\t') || text.trim().includes('\n')) {
            e.preventDefault();
            void onPaste(text);
          }
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlight((h) => Math.min(options.length - 1, h + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlight((h) => Math.max(0, h - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(options[highlight]);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setQuery(null);
          }
        }}
      />
      {open ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          className="absolute z-20 mt-1 max-h-64 w-[26rem] overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {options.map((a, n) => (
            <li
              key={a.id}
              id={`${id}-opt-${n}`}
              role="option"
              aria-selected={n === highlight}
              aria-disabled={a.isGroup || undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(a);
              }}
              className={cn(
                'flex cursor-pointer justify-between gap-2 rounded px-2 py-1 text-sm',
                n === highlight && 'bg-muted',
                a.isGroup && 'cursor-not-allowed text-muted-foreground',
              )}
            >
              <span>
                <span className="font-mono">{a.code}</span>{' '}
                {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
              </span>
              {a.isGroup ? <span className="text-xs">{t('acc.lines.group')}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {value && value.control !== 'none' ? (
        <span className="sr-only">{t('acc.lines.partyNeeded')}</span>
      ) : null}
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}

function LineMenu({
  n,
  onDuplicate,
  onInsert,
  onDelete,
  onNarration,
}: {
  n: number;
  onDuplicate: () => void;
  onInsert: () => void;
  onDelete: () => void;
  onNarration: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const item =
    'rounded px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('acc.lines.menu', { n })}
        >
          ⋯
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-52 p-1">
        <div role="menu" aria-label={t('acc.lines.menu', { n })} className="flex flex-col">
          <button type="button" role="menuitem" className={item} onClick={run(onDuplicate)}>
            {t('acc.lines.duplicate')}
          </button>
          <button type="button" role="menuitem" className={item} onClick={run(onInsert)}>
            {t('acc.lines.insertAbove')}
          </button>
          <button type="button" role="menuitem" className={item} onClick={run(onNarration)}>
            {t('acc.lines.lineNarration')}
          </button>
          <button
            type="button"
            role="menuitem"
            className={cn(item, 'text-danger')}
            onClick={run(onDelete)}
          >
            {t('acc.lines.delete')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Budget check while entering (P4-08): the lines against the approved budget of the year, a
 * moment after typing stops. Warn mode shows it; block mode says submit will be refused.
 */
function BudgetWarning({
  date,
  voucherId,
  lines,
}: {
  date: string;
  voucherId: string | null;
  lines: readonly VoucherLine[];
}) {
  const { t, locale } = useI18n();
  const bootstrap = useMetaBootstrap(locale);
  const budgets = bootstrap.data?.entities.some((e) => e.key === 'accounting.budget') ?? false;
  const wanted = useMemo<BudgetCheckRequest | null>(() => {
    const picked = lines
      .filter((l) => l.account_id && !dec(l.debit).isZero())
      .map((l) => ({
        accountId: l.account_id,
        costCenterId: l.cost_center_id || null,
        debit: toMoneyString(dec(l.debit)),
        credit: '0.00',
      }));
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && picked.length
      ? { date, lines: picked, voucherId }
      : null;
  }, [date, lines, voucherId]);
  const [body, setBody] = useState<BudgetCheckRequest | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setBody(wanted), 600);
    return () => clearTimeout(timer);
  }, [wanted]);
  const check = useBudgetCheck(body ?? { date: '', lines: [] }, budgets && body !== null);
  const out = check.data;
  if (!budgets || !body || !out || out.mode === 'none' || !out.exceeded.length) return null;
  const amount = (v: string) => formatMoney(v, { locale, symbol: false });
  return (
    <InlineAlert tone={out.mode === 'block' ? 'danger' : 'warning'}>
      <p className="font-medium">
        {t(out.mode === 'block' ? 'acc.budget.blocked' : 'acc.budget.warning')}
      </p>
      <ul className="list-disc ps-5">
        {out.exceeded.map((e) => (
          <li key={`${e.accountId}-${e.costCenterId ?? ''}`}>
            {t('acc.budget.over', {
              account: `${e.accountCode} ${e.accountName}${e.costCenterName ? ` (${e.costCenterName})` : ''}`,
              over: amount(e.over),
              budget: amount(e.budget),
              used: amount(e.actual),
            })}
          </li>
        ))}
      </ul>
    </InlineAlert>
  );
}
