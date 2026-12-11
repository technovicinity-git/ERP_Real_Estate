'use client';
// Construction (P5-14): progress per building and work package, the project's milestones and the
// budget by cost head against what the ledger shows for the project's cost centre. Recording
// progress (`re.construction.create`) reaches every milestone whose trigger is now met in all its
// buildings: its waiting instalments get their due date and customers are told (toast says so).
import {
  isApiError,
  useAccountPicker,
  useAddProgress,
  useCan,
  useConstruction,
  useRealEstateProjects,
  useSetBudget,
} from '@nexus/api-client';
import {
  type AddProgressRequest,
  type ConstructionOverview,
  COST_HEADS,
  type CostHead,
  Decimal,
  todayIn,
  WORK_PACKAGES,
  type WorkPackage,
} from '@nexus/contracts';
import { formatDate, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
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
  Skeleton,
  StatCard,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import { type FormEvent, useId, useState } from 'react';

const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/;

// Enum values are snake_case; translation keys are lowerCamel.
const camel = (v: string) => v.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const packageKey = (p: WorkPackage) => `re.construction.wp.${camel(p)}` as MessageKey;
const headKey = (h: CostHead) => `re.construction.head.${camel(h)}` as MessageKey;

export function ConstructionPage({ projectId: linked }: { projectId?: string }) {
  const { t, locale } = useI18n();
  const projects = useRealEstateProjects();
  const [picked, setPicked] = useState<string | null>(linked ?? null);
  const projectId = picked ?? projects.data?.[0]?.id ?? null;
  const overview = useConstruction(projectId);
  const pickerId = useId();

  if (projects.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-60 w-full" />
      </div>
    );
  if (projects.error)
    return (
      <EmptyState
        headingLevel={1}
        title={t('state.error.title')}
        description={isApiError(projects.error) ? projects.error.message : t('errors.network')}
        action={<Button onClick={() => void projects.refetch()}>{t('state.error.retry')}</Button>}
      />
    );
  if (!projects.data.length)
    return (
      <EmptyState
        headingLevel={1}
        title={t('re.construction.noProjects')}
        description={t('re.construction.noProjectsHint')}
      />
    );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('re.construction.title')}
        actions={
          <>
            <label className="sr-only" htmlFor={pickerId}>
              {t('re.grid.project')}
            </label>
            <NativeSelect
              id={pickerId}
              className="w-56"
              value={projectId ?? ''}
              onChange={(e) => setPicked(e.target.value)}
            >
              {projects.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {(locale === 'bn' && p.nameBn) || p.name}
                </option>
              ))}
            </NativeSelect>
          </>
        }
      />
      {overview.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-3">
          <span className="sr-only">{t('state.loading')}</span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-60 w-full" />
        </div>
      ) : overview.error || !overview.data ? (
        <EmptyState
          title={t('state.error.title')}
          description={isApiError(overview.error) ? overview.error.message : t('errors.network')}
          action={<Button onClick={() => void overview.refetch()}>{t('state.error.retry')}</Button>}
        />
      ) : (
        <ConstructionView o={overview.data} />
      )}
    </div>
  );
}

function ConstructionView({ o }: { o: ConstructionOverview }) {
  const { t, locale } = useI18n();
  const canRecord = useCan('re.construction.create');
  const canBudget = useCan('re.construction.update');
  const accountsVisible = [
    useCan('acc.account.read'),
    useCan('acc.voucher.create'),
    useCan('acc.voucher.read'),
  ].some(Boolean);
  const [recording, setRecording] = useState(false);
  const [budgeting, setBudgeting] = useState(false);
  const reached = o.milestones.filter((m) => m.reachedOn).length;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={t('re.construction.overall')} value={`${o.overall}%`} />
        <StatCard
          label={t('re.construction.milestonesReached')}
          value={`${reached} / ${o.milestones.length}`}
        />
        <StatCard
          label={t('re.construction.spent')}
          value={<MoneyText amount={o.budget.totals.actual} locale={locale} />}
        />
      </div>

      <section aria-labelledby="progress-h" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="progress-h" className="text-lg font-semibold">
            {t('re.construction.progress')}
          </h2>
          {canRecord ? (
            <Button type="button" onClick={() => setRecording(true)}>
              {t('re.construction.record')}
            </Button>
          ) : null}
        </div>
        <div className="relative overflow-x-auto rounded-card border">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('re.construction.progress')}</caption>
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('re.construction.workPackage')}
                </th>
                {o.buildings.map((b) => (
                  <th key={b.id} scope="col" className="px-3 py-2 text-end font-medium">
                    {b.code}
                  </th>
                ))}
                <th scope="col" className="w-40 px-3 py-2 text-start font-medium">
                  {t('re.construction.average')}
                </th>
              </tr>
            </thead>
            <tbody>
              {o.packages.map((p) => (
                <tr key={p.workPackage} className="border-t">
                  <th scope="row" className="px-3 py-1.5 text-start font-normal">
                    {t(packageKey(p.workPackage))}
                  </th>
                  {o.buildings.map((b) => (
                    <td key={b.id} className="px-3 py-1.5 text-end tabular-nums">
                      {p.byBuilding[b.id] ? `${p.byBuilding[b.id]}%` : '—'}
                    </td>
                  ))}
                  <td className="px-3 py-1.5">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-muted" aria-hidden="true">
                        <div
                          className="h-2 rounded-full bg-primary"
                          style={{ width: `${Math.min(100, Number(p.average))}%` }}
                        />
                      </div>
                      <span className="w-14 text-end tabular-nums">{p.average}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="milestones-h" className="flex flex-col gap-2">
          <h2 id="milestones-h" className="text-lg font-semibold">
            {t('re.construction.milestones')}
          </h2>
          {o.milestones.length ? (
            <ul className="flex flex-col divide-y rounded-card border text-sm">
              {o.milestones.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="flex flex-col">
                    <span className="font-medium">{m.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {m.workPackage
                        ? t('re.construction.trigger', {
                            pkg: t(packageKey(m.workPackage)),
                            pct: m.triggerPercent ?? '100',
                            where: m.buildingCode ?? t('re.construction.allBuildings'),
                          })
                        : t('re.construction.manual')}
                    </span>
                  </div>
                  {m.reachedOn ? (
                    <StatusBadge tone="success">
                      {t('re.construction.reachedOn', {
                        date: formatDate(m.reachedOn, { locale }),
                      })}
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">
                      {m.expectedOn
                        ? t('re.construction.expectedOn', {
                            date: formatDate(m.expectedOn, { locale }),
                          })
                        : t('re.construction.notReached')}
                    </StatusBadge>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('re.construction.noMilestones')}</p>
          )}
        </section>

        <section aria-labelledby="recent-h" className="flex flex-col gap-2">
          <h2 id="recent-h" className="text-lg font-semibold">
            {t('re.construction.recent')}
          </h2>
          {o.recent.length ? (
            <ul className="flex flex-col divide-y rounded-card border text-sm">
              {o.recent.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 p-3">
                  <span>
                    <span className="font-medium">{t(packageKey(r.workPackage))}</span> ·{' '}
                    {r.buildingCode ?? t('re.construction.allBuildings')} ·{' '}
                    <span className="tabular-nums">{r.percent}%</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatDate(r.date, { locale })}
                    {r.byName ? ` · ${r.byName}` : ''}
                    {r.note ? ` · ${r.note}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('re.construction.noProgress')}</p>
          )}
        </section>
      </div>

      <section aria-labelledby="budget-h" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="budget-h" className="text-lg font-semibold">
            {t('re.construction.budget')}
          </h2>
          {canBudget && accountsVisible ? (
            <Button type="button" variant="outline" onClick={() => setBudgeting(true)}>
              {t('re.construction.editBudget')}
            </Button>
          ) : null}
        </div>
        {o.budget.lines.length ? (
          <div className="relative overflow-x-auto rounded-card border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('re.construction.budget')}</caption>
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('re.construction.costHead')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('re.construction.account')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('re.construction.budgeted')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('re.construction.actual')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('re.construction.variance')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {o.budget.lines.map((l) => {
                  const over = new Decimal(l.variance).lt(0);
                  return (
                    <tr key={l.costHead} className="border-t">
                      <th scope="row" className="px-3 py-1.5 text-start font-normal">
                        {t(headKey(l.costHead))}
                      </th>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {l.accountCode} · {l.accountName}
                      </td>
                      <td className="px-3 py-1.5 text-end tabular-nums">
                        <MoneyText amount={l.budget} locale={locale} />
                      </td>
                      <td className="px-3 py-1.5 text-end tabular-nums">
                        <MoneyText amount={l.actual} locale={locale} />
                      </td>
                      <td
                        className={`px-3 py-1.5 text-end tabular-nums ${over ? 'text-danger' : ''}`}
                      >
                        <MoneyText amount={l.variance} locale={locale} />
                        {over ? (
                          <span className="sr-only"> {t('re.construction.over')}</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t font-semibold">
                <tr>
                  <th scope="row" colSpan={2} className="px-3 py-2 text-start">
                    {t('re.panel.total')}
                  </th>
                  <td className="px-3 py-2 text-end tabular-nums">
                    <MoneyText amount={o.budget.totals.budget} locale={locale} />
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums">
                    <MoneyText amount={o.budget.totals.actual} locale={locale} />
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums">
                    <MoneyText amount={o.budget.totals.variance} locale={locale} />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('re.construction.noBudget')}</p>
        )}
      </section>

      {recording ? <RecordDialog o={o} onClose={() => setRecording(false)} /> : null}
      {budgeting ? <BudgetDialog o={o} onClose={() => setBudgeting(false)} /> : null}
    </>
  );
}

function RecordDialog({ o, onClose }: { o: ConstructionOverview; onClose: () => void }) {
  const { t } = useI18n();
  const add = useAddProgress(o.project.id);
  const today = todayIn('Asia/Dhaka');
  const [v, setV] = useState<{
    buildingId: string;
    workPackage: WorkPackage;
    percent: string;
    date: string;
    note: string;
  }>({ buildingId: '', workPackage: 'piling', percent: '', date: today, note: '' });
  const [touched, setTouched] = useState(false);
  const percentError =
    touched && (!PERCENT.test(v.percent) || new Decimal(v.percent).gt(100))
      ? t('re.construction.percentInvalid')
      : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!PERCENT.test(v.percent) || new Decimal(v.percent).gt(100)) return;
    const body: AddProgressRequest = {
      workPackage: v.workPackage,
      percent: v.percent,
      date: v.date,
      buildingId: v.buildingId || null,
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
    };
    add.mutate(body, {
      onSuccess: (out) => {
        if (out.reached.length)
          for (const m of out.reached)
            toast.success(t('re.construction.reachedToast', { name: m.name, n: m.dated }));
        else toast.success(t('re.construction.recorded'));
        onClose();
      },
    });
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.construction.record')}</DialogTitle>
          </DialogHeader>
          <FormField label={t('re.construction.building')}>
            {(p) => (
              <NativeSelect
                {...p}
                value={v.buildingId}
                onChange={(e) => setV({ ...v, buildingId: e.target.value })}
              >
                <option value="">{t('re.construction.allBuildings')}</option>
                {o.buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} · {b.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t('re.construction.workPackage')}>
            {(p) => (
              <NativeSelect
                {...p}
                value={v.workPackage}
                onChange={(e) => setV({ ...v, workPackage: e.target.value as WorkPackage })}
              >
                {WORK_PACKAGES.map((w) => (
                  <option key={w} value={w}>
                    {t(packageKey(w))}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('re.construction.percent')} error={percentError}>
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={v.percent}
                  onChange={(e) => setV({ ...v, percent: e.target.value.trim() })}
                  onBlur={() => setTouched(true)}
                />
              )}
            </FormField>
            <FormField label={t('re.collection.date')}>
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  max={today}
                  value={v.date}
                  onChange={(e) => setV({ ...v, date: e.target.value || today })}
                />
              )}
            </FormField>
          </div>
          <FormField label={t('re.construction.note')}>
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                value={v.note}
                onChange={(e) => setV({ ...v, note: e.target.value })}
              />
            )}
          </FormField>
          {add.error ? (
            <InlineAlert tone="danger">
              {isApiError(add.error) ? add.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={add.isPending}>
              {t('re.construction.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface BudgetRow {
  costHead: CostHead;
  accountId: string;
  amount: string;
}

function BudgetDialog({ o, onClose }: { o: ConstructionOverview; onClose: () => void }) {
  const { t, locale } = useI18n();
  const set = useSetBudget(o.project.id);
  const accounts = useAccountPicker();
  const options = (accounts.data ?? []).filter(
    (a) =>
      !a.isGroup &&
      a.cashBank === 'none' &&
      (a.accountType === 'expense' || a.accountType === 'asset'),
  );
  const [rows, setRows] = useState<BudgetRow[]>(() =>
    o.budget.lines.map((l) => ({ costHead: l.costHead, accountId: l.accountId, amount: l.budget })),
  );
  const [touched, setTouched] = useState(false);
  const used = new Set(rows.map((r) => r.costHead));
  const free = COST_HEADS.filter((h) => !used.has(h));
  const rowError = (r: BudgetRow) =>
    !r.accountId
      ? t('re.construction.accountRequired')
      : !AMOUNT.test(r.amount)
        ? t('re.hold.moneyInvalid')
        : null;
  const patch = (i: number, p: Partial<BudgetRow>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (rows.some((r) => rowError(r))) return;
    set.mutate(
      { lines: rows },
      {
        onSuccess: () => {
          toast.success(t('re.construction.budgetSaved'));
          onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-3xl">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.construction.editBudget')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('re.construction.budgetHint')}</p>
          {accounts.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <ul className="flex flex-col gap-3">
              {rows.map((r, i) => {
                const error = touched ? rowError(r) : null;
                return (
                  <li
                    key={r.costHead}
                    className="grid items-end gap-2 rounded-card border p-3 sm:grid-cols-[10rem_1fr_10rem_auto]"
                  >
                    <span className="pb-2 text-sm font-medium">{t(headKey(r.costHead))}</span>
                    <FormField label={t('re.construction.account')} error={error}>
                      {(p) => (
                        <NativeSelect
                          {...p}
                          value={r.accountId}
                          onChange={(e) => patch(i, { accountId: e.target.value })}
                        >
                          <option value="">{t('re.construction.pickAccount')}</option>
                          {options.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.code} · {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </FormField>
                    <FormField label={t('re.construction.budgeted')}>
                      {(p) => (
                        <Input
                          {...p}
                          inputMode="decimal"
                          value={r.amount}
                          onChange={(e) => patch(i, { amount: e.target.value.trim() })}
                        />
                      )}
                    </FormField>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setRows(rows.filter((_, j) => j !== i))}
                    >
                      {t('re.wizard.remove')}
                      <span className="sr-only"> {t(headKey(r.costHead))}</span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {free.length ? (
            <AddHead
              free={free}
              onAdd={(h) => setRows([...rows, { costHead: h, accountId: '', amount: '' }])}
            />
          ) : null}
          {set.error ? (
            <InlineAlert tone="danger">
              {isApiError(set.error) ? set.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={set.isPending || accounts.isPending}>
              {t('re.construction.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddHead({ free, onAdd }: { free: CostHead[]; onAdd: (h: CostHead) => void }) {
  const { t } = useI18n();
  const [head, setHead] = useState<CostHead>(free[0]!);
  const current = free.includes(head) ? head : free[0]!;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <FormField label={t('re.construction.costHead')} className="min-w-48">
        {(p) => (
          <NativeSelect
            {...p}
            value={current}
            onChange={(e) => setHead(e.target.value as CostHead)}
          >
            {free.map((h) => (
              <option key={h} value={h}>
                {t(headKey(h))}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
      <Button type="button" variant="outline" onClick={() => onAdd(current)}>
        {t('re.construction.addHead')}
      </Button>
    </div>
  );
}
