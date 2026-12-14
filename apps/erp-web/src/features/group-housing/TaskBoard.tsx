'use client';
// Execution task board (P5b-09, wireframe gh-execution-task-board): tasks from planned to done
// on the shared KanbanBoard (drag and drop, or the card's "Move to" — the keyboard and phone
// path). Moving into Funded never moves directly: it opens the Fund dialog (the server's
// funding check with the figures it stores). The task drawer shows planned vs actual, the
// expenses (+ add), the funding check history and overrun cover under the project's policy
// (request, approve or reject). Spend by category sits under the board.
import {
  isApiError,
  useAddExpense,
  useCan,
  useDecideCover,
  useFundTask,
  useMoveTask,
  useRequestCover,
  useSaveTask,
  useTask,
  useTaskBoard,
} from '@nexus/api-client';
import {
  BOQ_CATEGORIES,
  type BoqCategory,
  type OverrunPolicy,
  type TaskBoard as Board,
  type TaskCard,
  type TaskStatus,
  todayIn,
} from '@nexus/contracts';
import { formatDate, formatDateTime, formatMoney, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  KanbanBoard,
  MoneyText,
  NativeSelect,
  PageHeader,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusBadge,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useMemo, useState } from 'react';

import {
  CATEGORY,
  errorText,
  Failed,
  fieldErrors,
  Loading,
  ProjectTabs,
  ReasonDialog,
  Section,
} from './Planning';

const LANES: { value: TaskStatus; label: MessageKey; color: string }[] = [
  { value: 'planned', label: 'gh.task.stPlanned', color: 'neutral' },
  { value: 'funded', label: 'gh.task.stFunded', color: 'info' },
  { value: 'in_progress', label: 'gh.task.stInProgress', color: 'warning' },
  { value: 'done', label: 'gh.task.stDone', color: 'success' },
];
export const POLICY: Record<OverrunPolicy, MessageKey> = {
  contingency_first: 'gh.task.policyContingency',
  member_call: 'gh.task.policyMemberCall',
  company_cover: 'gh.task.policyCompany',
  block: 'gh.task.policyBlock',
};

export function TaskBoardPage({ projectId }: { projectId: string }) {
  const board = useTaskBoard(projectId);
  if (board.isPending) return <Loading />;
  if (board.error || !board.data)
    return <Failed error={board.error} retry={() => void board.refetch()} />;
  return <BoardView b={board.data} />;
}

/** Lakh short form as a secondary hint ("18.2 lakh"); the full amount is in the drawer. */
function lakh(amount: string, t: ReturnType<typeof useI18n>['t']) {
  return t('gh.task.lakh', { n: (Number(amount) / 100000).toFixed(1) });
}

function BoardView({ b }: { b: Board }) {
  const { t, locale } = useI18n();
  const canCreate = useCan('gh.task.create');
  const canUpdate = useCan('gh.task.update');
  const canFund = useCan('gh.task.fund');
  const move = useMoveTask();
  const [milestone, setMilestone] = useState('');
  const [category, setCategory] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [funding, setFunding] = useState<TaskCard | null>(null);
  const [completing, setCompleting] = useState<TaskCard | null>(null);
  const [unfunding, setUnfunding] = useState<TaskCard | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const fm = (v: string) => formatMoney(v, { locale });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 'n' && canCreate) setCreating(true);
      else if (e.key.toLowerCase() === 'b') setBlockedOnly((x) => !x);
      else if (e.key === '/') {
        e.preventDefault();
        document.querySelector<HTMLSelectElement>('#task-filters select')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const tasks = b.tasks.filter(
    (x) =>
      x.status !== 'cancelled' &&
      (!milestone || x.milestone?.id === milestone) &&
      (!category || x.category === category) &&
      (!blockedOnly || x.short !== null),
  );
  const run = (
    task: TaskCard,
    m: 'start' | 'complete' | 'unfund',
    extra: { date?: string; reason?: string } = {},
  ) => {
    setBusy((s) => new Set(s).add(task.id));
    move.mutate(
      { id: task.id, move: m, version: task.version, ...extra },
      {
        onSettled: () =>
          setBusy((s) => {
            const n = new Set(s);
            n.delete(task.id);
            return n;
          }),
        onSuccess: () =>
          toast.success(
            t('gh.task.moved', {
              name: task.name,
              lane: t(
                LANES.find(
                  (l) =>
                    l.value ===
                    (m === 'start' ? 'in_progress' : m === 'complete' ? 'done' : 'planned'),
                )!.label,
              ),
            }),
          ),
        onError: (e) =>
          toast.error(
            isApiError(e) && e.code === 'VERSION_CONFLICT'
              ? t('gh.task.conflict')
              : errorText(e, t('errors.network')),
          ),
      },
    );
  };
  const onMove = (id: string, lane: string) => {
    const task = b.tasks.find((x) => x.id === id);
    if (!task || task.status === lane) return;
    if (lane === 'funded' && task.status === 'planned') {
      if (!canFund) return toast.error(t('gh.task.noFundPermission'));
      return setFunding(task);
    }
    if (lane === 'in_progress' && task.status === 'funded') return run(task, 'start');
    if (lane === 'done' && task.status === 'in_progress') return setCompleting(task);
    if (lane === 'planned' && task.status === 'funded') return setUnfunding(task);
    toast.error(t('gh.task.cantMove', { name: task.name }));
  };
  const cards = tasks.map((x) => ({
    id: x.id,
    lane: x.status,
    name: x.name,
    title: (
      <button
        type="button"
        className="text-start underline-offset-2 hover:underline"
        onClick={() => setOpen(x.id)}
      >
        {x.name}
      </button>
    ),
    meta: (
      <div className="flex flex-col gap-1">
        <span>
          {t(CATEGORY[x.category])}
          {x.milestone ? ` · ${x.milestone.name}` : ''}
        </span>
        <span className="tabular-nums">
          <MoneyText amount={x.plannedCost} locale={locale} />{' '}
          <span className="text-muted-foreground">({lakh(x.plannedCost, t)})</span>
        </span>
        {x.status === 'in_progress' || x.status === 'done' ? (
          <span>
            {t('gh.task.spentOf', {
              spent: lakh(x.spent, t),
              of: lakh(String(Number(x.plannedCost) + Number(x.covered)), t),
            })}
          </span>
        ) : null}
        {x.status === 'planned' ? (
          x.short ? (
            <StatusBadge tone="danger">{t('gh.task.blocked', { amount: fm(x.short) })}</StatusBadge>
          ) : (
            <StatusBadge tone="success">{t('gh.task.canFund')}</StatusBadge>
          )
        ) : null}
        {x.fundedOn && x.status === 'funded' ? (
          <span>{t('gh.task.fundedOn', { date: formatDate(x.fundedOn, { locale }) })}</span>
        ) : null}
        {x.completedOn ? <span>✓ {formatDate(x.completedOn, { locale })}</span> : null}
        {x.overrun?.pending ? (
          <StatusBadge tone="warning">{t('gh.task.coverPending')}</StatusBadge>
        ) : null}
        {x.overrun?.blocked ? (
          <StatusBadge tone="danger">{t('gh.task.spendBlocked')}</StatusBadge>
        ) : null}
        {x.status === 'planned' && canFund ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={x.short !== null}
            title={x.short ? t('gh.task.blocked', { amount: fm(x.short) }) : undefined}
            onClick={() => setFunding(x)}
          >
            {t('gh.task.fund')}
          </Button>
        ) : null}
      </div>
    ),
  }));
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/execution"
            label={t('gh.pick.execution')}
            linkComponent={Link}
          />
        }
        title={t('gh.task.title', { name: b.project.name })}
        description={t('gh.task.figures', {
          available: fm(b.available),
          committed: fm(b.committed),
          policy: t(POLICY[b.policy]),
        })}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href={`/group-housing/planning/${b.project.id}#timeline-h`}>
                {t('gh.plan.timeline')}
              </Link>
            </Button>
            {canCreate ? (
              <Button type="button" onClick={() => setCreating(true)} aria-keyshortcuts="N">
                {t('gh.task.new')}
              </Button>
            ) : null}
          </div>
        }
      />
      <ProjectTabs projectId={b.project.id} current="execution" />
      {Number(b.available) < 0 ? (
        <InlineAlert tone="danger">
          {t('gh.fund.negative', { amount: fm(b.available.replace('-', '')) })}
        </InlineAlert>
      ) : null}
      <div id="task-filters" className="flex flex-wrap items-end gap-3">
        <FormField label={t('gh.task.milestone')}>
          {(p) => (
            <NativeSelect {...p} value={milestone} onChange={(e) => setMilestone(e.target.value)}>
              <option value="">{t('gh.task.all')}</option>
              {b.milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('gh.boq.category')}>
          {(p) => (
            <NativeSelect {...p} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{t('gh.task.all')}</option>
              {BOQ_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(CATEGORY[c])}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={blockedOnly}
            onChange={(e) => setBlockedOnly(e.target.checked)}
            aria-keyshortcuts="B"
          />
          {t('gh.task.blockedOnly')}
        </label>
      </div>
      {b.tasks.length === 0 ? (
        <EmptyState
          title={t('gh.task.empty')}
          description={t('gh.task.emptyHelp')}
          action={
            canCreate ? (
              <Button type="button" onClick={() => setCreating(true)}>
                {t('gh.task.new')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <KanbanBoard
          lanes={LANES.map((l) => ({ value: l.value, label: t(l.label), color: l.color }))}
          cards={cards}
          onMove={onMove}
          busyIds={busy}
          canMove={canUpdate || canFund}
          labels={{
            moveTo: (name) => t('gh.task.moveTo', { name }),
            empty: t('gh.task.laneEmpty'),
            count: (n) => String(n),
          }}
        />
      )}
      <SpendTable b={b} />
      {funding ? (
        <FundDialog task={funding} available={b.available} onClose={() => setFunding(null)} />
      ) : null}
      {completing ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => (o ? undefined : setCompleting(null))}
          title={t('gh.task.completeTitle', { name: completing.name })}
          description={t('gh.task.completeHelp', { date: formatDate(todayIn(), { locale }) })}
          confirmLabel={t('gh.task.complete')}
          cancelLabel={t('security.cancel')}
          onConfirm={() => {
            run(completing, 'complete');
            setCompleting(null);
          }}
        />
      ) : null}
      {unfunding ? (
        <ReasonDialog
          title={t('gh.task.unfundTitle', { name: unfunding.name })}
          label={t('gh.task.reason')}
          confirm={t('gh.task.unfund')}
          busy={move.isPending}
          onClose={() => setUnfunding(null)}
          onConfirm={(reason) => {
            run(unfunding, 'unfund', { reason });
            setUnfunding(null);
          }}
        />
      ) : null}
      {creating ? (
        <TaskForm
          projectId={b.project.id}
          milestones={b.milestones}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {open ? (
        <TaskDrawer
          id={open}
          projectId={b.project.id}
          milestones={b.milestones}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

function FundDialog({
  task,
  available,
  onClose,
}: {
  task: TaskCard;
  available: string;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const fund = useFundTask();
  const after = (Number(available) - Number(task.remaining)).toFixed(2);
  const enough = Number(after) >= 0;
  const money = (v: string) => <MoneyText amount={v} locale={locale} highlightNegative />;
  const submit = () =>
    fund.mutate(
      { id: task.id, version: task.version },
      {
        onSuccess: () => {
          toast.success(t('gh.task.funded', { name: task.name }));
          onClose();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('gh.task.fundTitle', { name: task.name })}</DialogTitle>
        </DialogHeader>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          <dt>{t('gh.task.remaining')}</dt>
          <dd className="text-end tabular-nums">{money(task.remaining)}</dd>
          <dt>{t('gh.task.availableNow')}</dt>
          <dd className="text-end tabular-nums">
            {money(available)}{' '}
            {enough ? <span className="text-success">✓ {t('gh.task.enough')}</span> : null}
          </dd>
          <dt>{t('gh.task.availableAfter')}</dt>
          <dd className="text-end tabular-nums">{money(after)}</dd>
        </dl>
        <p className="text-xs text-muted-foreground">{t('gh.task.checkSaved')}</p>
        {!enough ? (
          <InlineAlert tone="danger">
            {t('gh.task.blocked', { amount: formatMoney((-Number(after)).toFixed(2), { locale }) })}
          </InlineAlert>
        ) : null}
        {fund.error ? (
          <InlineAlert tone="danger">
            {isApiError(fund.error) && fund.error.rule === 'not_enough_funds'
              ? fund.error.message
              : errorText(fund.error, t('errors.network'))}
          </InlineAlert>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('security.cancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={!enough || fund.isPending}>
            {fund.isPending ? t('admin.saving') : t('gh.task.fundConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TaskForm({
  projectId,
  milestones,
  task,
  onClose,
}: {
  projectId: string;
  milestones: Board['milestones'];
  task?: TaskCard;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const save = useSaveTask(projectId);
  const [v, setV] = useState<Record<string, string>>(
    task
      ? {
          name: task.name,
          category: task.category,
          milestoneId: task.milestone?.id ?? '',
          plannedStart: task.plannedStart,
          plannedEnd: task.plannedEnd,
          plannedCost: task.plannedCost,
        }
      : { category: 'structure', plannedStart: todayIn(), plannedEnd: todayIn() },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));
  const locked = !!task && task.status !== 'planned';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!v['name']?.trim()) found['name'] = t('form.required');
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(v['plannedCost']?.trim() ?? ''))
      found['plannedCost'] = t('gh.plan.badAmount');
    if (!v['plannedStart']) found['plannedStart'] = t('form.required');
    if (!v['plannedEnd'] || (v['plannedEnd'] ?? '') < (v['plannedStart'] ?? ''))
      found['plannedEnd'] = t('gh.task.endAfterStart');
    setErrors(found);
    if (Object.keys(found).length) return;
    save.mutate(
      {
        ...(task ? { id: task.id, version: task.version } : {}),
        name: v['name']!.trim(),
        category: v['category'] as BoqCategory,
        milestoneId: v['milestoneId'] || null,
        plannedStart: v['plannedStart']!,
        plannedEnd: v['plannedEnd']!,
        plannedCost: v['plannedCost']!.trim(),
      },
      {
        onSuccess: () => {
          toast.success(t('gh.task.saved'));
          onClose();
        },
        onError: (er) => setErrors(fieldErrors(er)),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{task ? t('gh.task.edit') : t('gh.task.new')}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label={t('gh.task.name')} error={errors['name']} className="sm:col-span-2">
              {(p) => (
                <Input
                  {...p}
                  value={v['name'] ?? ''}
                  onChange={(e) => put('name', e.target.value)}
                />
              )}
            </FormField>
            <FormField label={t('gh.boq.category')} error={errors['category']}>
              {(p) => (
                <NativeSelect
                  {...p}
                  disabled={locked}
                  value={v['category']}
                  onChange={(e) => put('category', e.target.value)}
                >
                  {BOQ_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(CATEGORY[c])}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <FormField label={t('gh.task.milestone')} error={errors['milestoneId']}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={v['milestoneId'] ?? ''}
                  onChange={(e) => put('milestoneId', e.target.value)}
                >
                  <option value="">{t('gh.task.noMilestone')}</option>
                  {milestones.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <FormField label={t('gh.task.plannedStart')} error={errors['plannedStart']}>
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  value={v['plannedStart'] ?? ''}
                  onChange={(e) => put('plannedStart', e.target.value)}
                />
              )}
            </FormField>
            <FormField label={t('gh.task.plannedEnd')} error={errors['plannedEnd']}>
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  value={v['plannedEnd'] ?? ''}
                  onChange={(e) => put('plannedEnd', e.target.value)}
                />
              )}
            </FormField>
            <FormField
              label={t('gh.task.plannedCost')}
              error={errors['plannedCost']}
              hint={locked ? t('gh.task.costLocked') : undefined}
            >
              {(p) => (
                <Input
                  {...p}
                  disabled={locked}
                  inputMode="decimal"
                  value={v['plannedCost'] ?? ''}
                  onChange={(e) => put('plannedCost', e.target.value)}
                />
              )}
            </FormField>
          </div>
          {save.error && !Object.keys(fieldErrors(save.error)).length ? (
            <InlineAlert tone="danger">{errorText(save.error, t('errors.network'))}</InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('security.cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? t('admin.saving') : t('gh.task.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TaskDrawer({
  id,
  projectId,
  milestones,
  onClose,
}: {
  id: string;
  projectId: string;
  milestones: Board['milestones'];
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const detail = useTask(id);
  const canExpense = useCan('gh.expense.create');
  const canUpdate = useCan('gh.task.update');
  const canApprove = useCan('gh.overrun.approve');
  const decide = useDecideCover();
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState<{ id: string; version: number } | null>(null);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const d = detail.data;
  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent
        closeLabel={t('shell.nav.close')}
        className="w-full overflow-y-auto sm:max-w-xl"
      >
        <SheetHeader>
          <SheetTitle>{d ? d.task.name : t('state.loading')}</SheetTitle>
        </SheetHeader>
        {detail.isPending ? (
          <div className="p-4">
            <Skeleton className="h-64 w-full" />
          </div>
        ) : detail.error || !d ? (
          <div className="p-4">
            <InlineAlert tone="danger">{errorText(detail.error, t('errors.network'))}</InlineAlert>
          </div>
        ) : (
          <div className="flex flex-col gap-4 p-4 text-sm">
            <dl className="grid grid-cols-2 gap-2">
              <dt className="text-muted-foreground">{t('gh.boq.category')}</dt>
              <dd>{t(CATEGORY[d.task.category])}</dd>
              <dt className="text-muted-foreground">{t('gh.task.milestone')}</dt>
              <dd>{d.task.milestone?.name ?? '—'}</dd>
              <dt className="text-muted-foreground">{t('gh.task.dates')}</dt>
              <dd>
                {formatDate(d.task.plannedStart, { locale })} –{' '}
                {formatDate(d.task.plannedEnd, { locale })}
              </dd>
              <dt className="text-muted-foreground">{t('gh.task.plannedCost')}</dt>
              <dd className="tabular-nums">{money(d.task.plannedCost)}</dd>
              <dt className="text-muted-foreground">{t('gh.task.covered')}</dt>
              <dd className="tabular-nums">{money(d.task.covered)}</dd>
              <dt className="text-muted-foreground">{t('gh.task.spent')}</dt>
              <dd className="tabular-nums">{money(d.task.spent)}</dd>
              <dt className="text-muted-foreground">{t('gh.task.remaining')}</dt>
              <dd className="tabular-nums">{money(d.task.remaining)}</dd>
            </dl>
            {canUpdate && d.task.status !== 'done' && d.task.status !== 'cancelled' ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => setEditing(true)}
              >
                {t('gh.task.edit')}
              </Button>
            ) : null}
            <Section id="exp-h" title={t('gh.task.expenses')}>
              {d.expenses.length === 0 ? (
                <p className="text-muted-foreground">{t('gh.task.noExpenses')}</p>
              ) : (
                <ul className="flex flex-col divide-y rounded-card border">
                  {d.expenses.map((e) => (
                    <li key={e.id} className="flex flex-wrap justify-between gap-2 p-2">
                      <span>
                        {formatDate(e.date, { locale })} · {e.description}
                        {e.billRef ? ` · ${t('gh.task.bill', { ref: e.billRef })}` : ''}
                        {e.voucher ? (
                          <span className="text-xs text-muted-foreground">
                            {' '}
                            · {e.voucher.docNo}
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">
                        {money(e.amount)}{' '}
                        {e.status === 'cancelled' ? (
                          <StatusBadge tone="danger">{t('gh.fund.cancelled')}</StatusBadge>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {canExpense && (d.task.status === 'funded' || d.task.status === 'in_progress') ? (
                <ExpenseForm taskId={id} accounts={d.accounts} policy={d.policy} />
              ) : null}
            </Section>
            <Section id="cover-h" title={t('gh.task.overrunTitle')}>
              <p className="text-muted-foreground">
                {t('gh.task.policyLine', { policy: t(POLICY[d.policy]) })}
                {d.policy === 'contingency_first'
                  ? ` · ${t('gh.task.contingencyLeft', { amount: formatMoney(d.contingencyLeft, { locale }) })}`
                  : ''}
              </p>
              {d.covers.map((c) => (
                <div key={c.id} className="flex flex-col gap-1 rounded-card border p-2">
                  <p className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone={
                        c.status === 'approved'
                          ? 'success'
                          : c.status === 'rejected'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {t(
                        c.status === 'approved'
                          ? 'gh.task.coverApproved'
                          : c.status === 'rejected'
                            ? 'gh.task.coverRejected'
                            : 'gh.task.coverPending',
                      )}
                    </StatusBadge>
                    {money(c.amount)} · {t(POLICY[c.policy])} · {c.reason}
                  </p>
                  <ul className="text-xs text-muted-foreground">
                    {c.postings.map((p, i) => (
                      <li key={i}>
                        {t('gh.task.posting', {
                          book: t(
                            p.book === 'company'
                              ? 'gh.task.bookCompany'
                              : p.book === 'fund'
                                ? 'gh.task.bookFund'
                                : 'gh.task.bookMemo',
                          ),
                          debit: p.debit,
                          credit: p.credit,
                          amount: formatMoney(p.amount, { locale }),
                        })}
                      </li>
                    ))}
                  </ul>
                  {c.result ? <p className="text-xs">{c.result}</p> : null}
                  {c.comment ? <p className="text-xs">{c.comment}</p> : null}
                  {c.status === 'pending' && canApprove ? (
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={decide.isPending}
                        onClick={() =>
                          decide.mutate(
                            { id: c.id, version: c.version, decision: 'approve' },
                            {
                              onSuccess: () => toast.success(t('gh.task.coverApproved')),
                              onError: (e) => toast.error(errorText(e, t('errors.network'))),
                            },
                          )
                        }
                      >
                        {t('gh.task.approveCover')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setRejecting({ id: c.id, version: c.version })}
                      >
                        {t('gh.plan.reject')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
              {canUpdate &&
              d.policy !== 'block' &&
              (d.task.status === 'funded' || d.task.status === 'in_progress') &&
              !d.covers.some((c) => c.status === 'pending') ? (
                <CoverForm taskId={id} />
              ) : null}
              {d.policy === 'block' ? (
                <InlineAlert tone="warning">{t('gh.task.blockHelp')}</InlineAlert>
              ) : null}
            </Section>
            <Section id="checks-h" title={t('gh.task.checks')}>
              {d.checks.length === 0 ? (
                <p className="text-muted-foreground">{t('gh.task.noChecks')}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {d.checks.map((c, i) => (
                    <li key={i}>
                      {formatDateTime(c.checkedAt, { locale })} ·{' '}
                      {t('gh.task.checkLine', {
                        remaining: formatMoney(c.remaining, { locale }),
                        available: formatMoney(c.available, { locale }),
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        )}
        {editing && d ? (
          <TaskForm
            projectId={projectId}
            milestones={milestones}
            task={d.task}
            onClose={() => setEditing(false)}
          />
        ) : null}
        {rejecting ? (
          <ReasonDialog
            title={t('gh.task.rejectCover')}
            label={t('gh.plan.comment')}
            confirm={t('gh.plan.reject')}
            busy={decide.isPending}
            error={decide.error ? errorText(decide.error, t('errors.network')) : null}
            onClose={() => setRejecting(null)}
            onConfirm={(comment) =>
              decide.mutate(
                { ...rejecting, decision: 'reject', comment },
                { onSuccess: () => setRejecting(null) },
              )
            }
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function ExpenseForm({
  taskId,
  accounts,
  policy,
}: {
  taskId: string;
  accounts: { id: string; code: string; name: string }[];
  policy: OverrunPolicy;
}) {
  const { t } = useI18n();
  const add = useAddExpense(taskId);
  const [v, setV] = useState<Record<string, string>>({
    date: todayIn(),
    accountId: accounts[0]?.id ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(v['amount']?.trim() ?? '') || Number(v['amount']) <= 0)
      found['amount'] = t('gh.plan.badAmount');
    if (!v['description']?.trim()) found['description'] = t('form.required');
    if (!v['accountId']) found['accountId'] = t('form.required');
    setErrors(found);
    if (Object.keys(found).length) return;
    add.mutate(
      {
        date: v['date']!,
        amount: v['amount']!.trim(),
        description: v['description']!.trim(),
        billRef: v['billRef']?.trim() || null,
        accountId: v['accountId']!,
      },
      {
        onSuccess: () => {
          toast.success(t('gh.task.expenseSaved'));
          setV({ date: todayIn(), accountId: v['accountId'] ?? '' });
        },
        onError: (er) => setErrors(fieldErrors(er)),
      },
    );
  };
  const ruleMsg =
    add.error &&
    isApiError(add.error) &&
    (add.error.rule === 'overrun_blocked' || add.error.rule === 'overrun_needs_cover')
      ? add.error.message
      : null;
  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid grid-cols-2 gap-2 rounded-card border border-dashed p-2"
    >
      <FormField
        label={t('gh.fund.amount')}
        error={errors['amount'] && !ruleMsg ? errors['amount'] : undefined}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={v['amount'] ?? ''}
            onChange={(e) => put('amount', e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('gh.fund.date')} error={errors['date']}>
        {(p) => (
          <Input
            {...p}
            type="date"
            max={todayIn()}
            value={v['date'] ?? ''}
            onChange={(e) => put('date', e.target.value)}
          />
        )}
      </FormField>
      <FormField
        label={t('gh.task.expenseFor')}
        error={errors['description']}
        className="col-span-2"
      >
        {(p) => (
          <Input
            {...p}
            value={v['description'] ?? ''}
            onChange={(e) => put('description', e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('gh.task.billRef')}>
        {(p) => (
          <Input
            {...p}
            value={v['billRef'] ?? ''}
            onChange={(e) => put('billRef', e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('gh.task.paidFrom')} error={errors['accountId']}>
        {(p) => (
          <NativeSelect
            {...p}
            value={v['accountId'] ?? ''}
            onChange={(e) => put('accountId', e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
      {ruleMsg ? (
        <InlineAlert tone={policy === 'block' ? 'danger' : 'warning'} className="col-span-2">
          {ruleMsg}
        </InlineAlert>
      ) : null}
      {add.error && !ruleMsg && !Object.keys(fieldErrors(add.error)).length ? (
        <InlineAlert tone="danger" className="col-span-2">
          {errorText(add.error, t('errors.network'))}
        </InlineAlert>
      ) : null}
      <div className="col-span-2 flex justify-end">
        <Button type="submit" size="sm" disabled={add.isPending}>
          {add.isPending ? t('admin.saving') : t('gh.task.addExpense')}
        </Button>
      </div>
    </form>
  );
}

function CoverForm({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const request = useRequestCover(taskId);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const valid =
    /^\d{1,16}(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) > 0 && reason.trim().length > 0;
  return (
    <form
      noValidate
      className="grid grid-cols-2 gap-2 rounded-card border border-dashed p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        request.mutate(
          { amount: amount.trim(), reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(t('gh.task.coverRequested'));
              setAmount('');
              setReason('');
            },
          },
        );
      }}
    >
      <FormField label={t('gh.task.coverAmount')}>
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
      </FormField>
      <FormField label={t('gh.task.reason')}>
        {(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </FormField>
      {request.error ? (
        <InlineAlert tone="danger" className="col-span-2">
          {errorText(request.error, t('errors.network'))}
        </InlineAlert>
      ) : null}
      <div className="col-span-2 flex justify-end">
        <Button type="submit" size="sm" variant="outline" disabled={!valid || request.isPending}>
          {t('gh.task.requestCover')}
        </Button>
      </div>
    </form>
  );
}

function SpendTable({ b }: { b: Board }) {
  const { t, locale } = useI18n();
  const rows = useMemo(() => b.spend, [b.spend]);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  return (
    <Section id="spend-h" title={t('gh.task.spend')}>
      {rows.length === 0 ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.task.noSpend')}
        </p>
      ) : (
        <div
          role="region"
          aria-label={t('gh.plan.scrollTable')}
          // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="relative overflow-x-auto rounded-card border"
        >
          <table className="w-full text-sm">
            <caption className="sr-only">{t('gh.task.spend')}</caption>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('gh.boq.category')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.task.actual')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.task.plannedTasks')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.plan.boq')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.plan.budget')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.task.contingencyUsed')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.category} className="border-t">
                  <th scope="row" className="p-2 text-start font-normal">
                    {t(CATEGORY[r.category])}
                  </th>
                  <td className="p-2 text-end tabular-nums">{money(r.actual)}</td>
                  <td className="p-2 text-end tabular-nums">{money(r.planned)}</td>
                  <td className="p-2 text-end tabular-nums">{money(r.boq)}</td>
                  <td className="p-2 text-end tabular-nums">{money(r.budget)}</td>
                  <td className="p-2 text-end tabular-nums">
                    {money(r.contingencyUsed)} / {money(r.contingency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
