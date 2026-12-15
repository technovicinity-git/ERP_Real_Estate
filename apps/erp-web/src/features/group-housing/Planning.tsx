'use client';
// Planning of a group project (P5b-07, wireframe gh-boq-budget-editor): the project picker of
// the Planning / Joint accounts / Task board menus, the planning page (plan versions, the
// installment plan derived from the approved budget with its preview, milestones and the
// timeline) and the BOQ & budget editor (lines saved per row on blur, contingency per category,
// the reconciliation bar, compare with the version it is based on, submit / approve / reject).
// Every amount is computed by the server.
import {
  isApiError,
  useCan,
  useCopyPlanBase,
  useCreatePlanVersion,
  useDeleteBoqItem,
  useDeleteMilestone,
  useDerivationPreview,
  useDeriveInstallments,
  useGroupProjects,
  usePlanningOverview,
  usePlanTransition,
  usePlanVersion,
  useSaveBoqItem,
  useSaveBudget,
  useSaveMilestone,
  useTaskBoard,
  useUpdatePlanVersion,
} from '@nexus/api-client';
import {
  BOQ_CATEGORIES,
  type BoqCategory,
  type BoqItem,
  DERIVATION_METHODS,
  type DerivationMethod,
  type DerivationPreview,
  type Milestone,
  type PlanStatus,
  type PlanVersionDetail,
  todayIn,
} from '@nexus/contracts';
import { formatDate, formatMoney, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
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
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';

import { ProjectChoicePicker, useProjectChoice } from '../projects/project-choice';

export const CATEGORY: Record<BoqCategory, MessageKey> = {
  piling: 'gh.cat.piling',
  structure: 'gh.cat.structure',
  finishing: 'gh.cat.finishing',
  lift: 'gh.cat.lift',
  generator: 'gh.cat.generator',
  amenities: 'gh.cat.amenities',
  design: 'gh.cat.design',
  other: 'gh.cat.other',
};
const PLAN_STATUS: Record<PlanStatus, MessageKey> = {
  draft: 'gh.plan.stDraft',
  submitted: 'gh.plan.stSubmitted',
  approved: 'gh.plan.stApproved',
  superseded: 'gh.plan.stSuperseded',
  rejected: 'gh.plan.stRejected',
};
const PLAN_TONE: Record<PlanStatus, 'neutral' | 'info' | 'success' | 'danger' | 'warning'> = {
  draft: 'neutral',
  submitted: 'info',
  approved: 'success',
  superseded: 'neutral',
  rejected: 'danger',
};
const METHOD: Record<DerivationMethod, MessageKey> = {
  equal_per_unit: 'gh.plan.methodEqual',
  by_entitlement_size: 'gh.plan.methodSize',
  custom: 'gh.plan.methodCustom',
};

/** `2026-12` → "Dec 2026" / "ডিসে ২০২৬". */
export const monthLabel = (month: string, locale: 'en' | 'bn') =>
  formatDate(`${month}-01`, { locale }).slice(3);

export function Loading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">{t('state.loading')}</span>
      <Skeleton className="h-10 w-72" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

/** The page's error state; `headingLevel` 2 when it shows below the page title. */
export function Failed({
  error,
  retry,
  headingLevel = 1,
}: {
  error: unknown;
  retry: () => void;
  headingLevel?: 1 | 2;
}) {
  const { t } = useI18n();
  const denied = isApiError(error) && error.code === 'FORBIDDEN';
  return (
    <EmptyState
      headingLevel={headingLevel}
      title={
        denied
          ? t('gh.fund.noAccess')
          : isApiError(error) && error.code === 'NOT_FOUND'
            ? t('entity.notFound.title')
            : t('state.error.title')
      }
      description={isApiError(error) ? error.message : t('errors.network')}
      action={
        denied ? undefined : (
          <Button type="button" variant="outline" onClick={retry}>
            {t('state.error.retry')}
          </Button>
        )
      }
    />
  );
}

export const errorText = (error: unknown, fallback: string) =>
  isApiError(error) ? error.message : fallback;

/** Field errors of an API error by path (validation and business-rule details). */
export function fieldErrors(error: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (isApiError(error)) for (const d of error.details ?? []) out[d.path] = d.message;
  return out;
}

export function Section({
  id,
  title,
  actions,
  children,
}: {
  id: string;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- project picker

export type ProjectSection = 'planning' | 'funding' | 'execution' | 'replacement' | 'allocation';
const PICKER: Record<ProjectSection, { title: MessageKey; help: MessageKey }> = {
  planning: { title: 'gh.pick.planning', help: 'gh.pick.planningHelp' },
  funding: { title: 'gh.pick.funding', help: 'gh.pick.fundingHelp' },
  execution: { title: 'gh.pick.execution', help: 'gh.pick.executionHelp' },
  replacement: { title: 'gh.pick.replacement', help: 'gh.pick.replacementHelp' },
  allocation: { title: 'gh.pick.allocation', help: 'gh.pick.allocationHelp' },
};

/** The group projects, each opening the section (one card per project). */
export function ProjectPicker({ section }: { section: ProjectSection }) {
  const { t } = useI18n();
  const router = useRouter();
  const projects = useGroupProjects();
  const href = (id: string) => `/group-housing/${section}/${id}`;
  // Only looks: choosing where to go is not a visit (the project page records it).
  const choice = useProjectChoice(projects.data, { scopeKey: 'gh', record: false, hrefFor: href });
  const only = projects.data?.length === 1 ? projects.data[0]!.id : null;
  const target = choice.ready ? (choice.source === 'recent' ? choice.projectId : only) : null;
  useEffect(() => {
    if (target) router.replace(href(target));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- href is derived from section
  }, [target, router, section]);
  if (projects.isPending || (projects.data?.length && !choice.ready) || target) return <Loading />;
  if (projects.error)
    return <Failed error={projects.error} retry={() => void projects.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t(PICKER[section].title)}
        description={t(PICKER[section].help)}
        {...(projects.data.length > 1
          ? {
              actions: (
                <ProjectChoicePicker
                  projects={projects.data}
                  choice={{ ...choice, projectId: null }}
                />
              ),
            }
          : {})}
      />
      {projects.data.length === 0 ? (
        <EmptyState
          title={t('gh.project.empty')}
          description={t('gh.project.emptyHelp')}
          action={
            <Button asChild>
              <Link href="/group-housing/projects">{t('gh.project.list')}</Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {projects.data.map((p) => (
            <li key={p.id}>
              <Link
                href={`/group-housing/${section}/${p.id}`}
                className="flex h-full flex-col gap-1 rounded-card border p-4 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="font-semibold">
                  {p.code} · {p.name}
                </span>
                <span className="text-xs text-muted-foreground">
                  {p.fundBook
                    ? t('gh.project.jointAccount', { code: p.fundBook.code })
                    : t('gh.project.noFundBook')}
                </span>
                <span className="text-sm tabular-nums">
                  {t('gh.project.counts', { lands: p.lands, groups: p.groups, roster: p.roster })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Links between a project's planning, joint account and task board. */
export function ProjectTabs({
  projectId,
  current,
}: {
  projectId: string;
  current: 'project' | ProjectSection;
}) {
  const { t } = useI18n();
  const canList = useCan('gh.project.read');
  const projects = useGroupProjects({ enabled: canList });
  const choice = useProjectChoice(projects.data, {
    linked: projectId,
    scopeKey: 'gh',
    hrefFor: (id) =>
      current === 'project' ? `/group-housing/projects/${id}` : `/group-housing/${current}/${id}`,
  });
  const tabs = [
    ['planning', 'gh.pick.planning', 'gh.plan.read'],
    ['funding', 'gh.pick.funding', 'gh.deposit.read'],
    ['execution', 'gh.pick.execution', 'gh.task.read'],
    ['replacement', 'gh.pick.replacement', 'gh.replacement.read'],
    ['allocation', 'gh.pick.allocation', 'gh.allocation.read'],
  ] as const;
  const can = {
    'gh.plan.read': useCan('gh.plan.read'),
    'gh.deposit.read': useCan('gh.deposit.read'),
    'gh.task.read': useCan('gh.task.read'),
    'gh.replacement.read': useCan('gh.replacement.read'),
    'gh.allocation.read': useCan('gh.allocation.read'),
  };
  return (
    <div className="flex flex-wrap items-end justify-between gap-2 border-b">
      <nav aria-label={t('gh.pick.sections')} className="flex flex-wrap gap-1">
        <Link
          href={`/group-housing/projects/${projectId}`}
          aria-current={current === 'project' ? 'page' : undefined}
          className={
            current === 'project'
              ? 'border-b-2 border-primary px-3 py-2 text-sm font-medium'
              : 'px-3 py-2 text-sm text-muted-foreground hover:text-foreground'
          }
        >
          {t('gh.pick.project')}
        </Link>
        {tabs
          .filter(([, , perm]) => can[perm])
          .map(([key, label]) => (
            <Link
              key={key}
              href={`/group-housing/${key}/${projectId}`}
              aria-current={current === key ? 'page' : undefined}
              className={
                current === key
                  ? 'border-b-2 border-primary px-3 py-2 text-sm font-medium'
                  : 'px-3 py-2 text-sm text-muted-foreground hover:text-foreground'
              }
            >
              {t(label)}
            </Link>
          ))}
      </nav>
      {projects.data && projects.data.length > 1 ? (
        <ProjectChoicePicker projects={projects.data} choice={choice} className="mb-1" />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- planning page

export function PlanningPage({ projectId }: { projectId: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const overview = usePlanningOverview(projectId);
  const create = useCreatePlanVersion(projectId);
  const canEdit = useCan('gh.plan.edit');
  const canDerive = useCan('gh.installment_plan.derive');
  if (overview.isPending) return <Loading />;
  if (overview.error || !overview.data)
    return <Failed error={overview.error} retry={() => void overview.refetch()} />;
  const o = overview.data;
  const date = (v: string | null) => (v ? formatDate(v, { locale }) : '—');
  const newVersion = () =>
    create.mutate(
      { copyApproved: true },
      {
        onSuccess: (plan) => router.push(`/group-housing/plan-versions/${plan.id}`),
        onError: (e) => toast.error(errorText(e, t('errors.network'))),
      },
    );
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/planning"
            label={t('gh.pick.planning')}
            linkComponent={Link}
          />
        }
        title={`${o.project.code} · ${o.project.name}`}
        description={t('gh.plan.pageHelp')}
        actions={
          o.open ? (
            <Button asChild>
              <Link href={`/group-housing/plan-versions/${o.open.id}`}>
                {t('gh.plan.openVersion', { n: o.open.versionNo })}
              </Link>
            </Button>
          ) : canEdit ? (
            <Button type="button" onClick={newVersion} disabled={create.isPending}>
              {o.approved ? t('gh.plan.newRevision') : t('gh.plan.newPlan')}
            </Button>
          ) : null
        }
      />
      <ProjectTabs projectId={projectId} current="planning" />
      <Section id="versions-h" title={t('gh.plan.versions')}>
        {o.versions.length === 0 ? (
          <EmptyState title={t('gh.plan.empty')} description={t('gh.plan.emptyHelp')} />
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
              <thead className="bg-muted/40 text-start text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.plan.version')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.plan.status')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.plan.changeReason')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.budget')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.plan.approvedOn')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {o.versions.map((v) => (
                  <tr key={v.id} className="border-t">
                    <td className="p-2">
                      <Link
                        href={`/group-housing/plan-versions/${v.id}`}
                        className="font-medium underline underline-offset-2"
                      >
                        {t('gh.plan.vN', { n: v.versionNo })}
                      </Link>
                    </td>
                    <td className="p-2">
                      <StatusBadge tone={PLAN_TONE[v.status]}>
                        {t(PLAN_STATUS[v.status])}
                      </StatusBadge>
                    </td>
                    <td className="p-2">{v.changeReason ?? '—'}</td>
                    <td className="p-2 text-end tabular-nums">
                      {v.budgetTotal ? <MoneyText amount={v.budgetTotal} locale={locale} /> : '—'}
                    </td>
                    <td className="p-2">{date(v.approvedOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section id="installments-h" title={t('gh.plan.installmentPlan')}>
        {o.installmentPlan ? (
          <p className="rounded-card border p-3 text-sm">
            {t('gh.plan.planSummary', {
              v: o.installmentPlan.planVersionNo,
              start: o.installmentPlan.startMonth,
              months: o.installmentPlan.tenureMonths,
              method: t(METHOD[o.installmentPlan.method]),
            })}{' '}
            <strong className="tabular-nums">
              <MoneyText amount={o.installmentPlan.fundingTotal} locale={locale} />
            </strong>
          </p>
        ) : (
          <p className="rounded-card border p-3 text-sm text-muted-foreground">
            {o.approved ? t('gh.plan.noInstallments') : t('gh.plan.approveFirst')}
          </p>
        )}
        {o.approved && canDerive ? (
          <DeriveForm
            projectId={projectId}
            rosterActive={o.rosterActive}
            hasPlan={!!o.installmentPlan}
          />
        ) : null}
      </Section>
      <Milestones projectId={projectId} items={o.milestones} canEdit={canEdit} />
      <Timeline projectId={projectId} milestones={o.milestones} />
    </div>
  );
}

function DeriveForm({
  projectId,
  rosterActive,
  hasPlan,
}: {
  projectId: string;
  rosterActive: number;
  hasPlan: boolean;
}) {
  const { t, locale } = useI18n();
  const preview = useDerivationPreview(projectId);
  const derive = useDeriveInstallments(projectId);
  const [startMonth, setStart] = useState(todayIn().slice(0, 7));
  const [tenure, setTenure] = useState('36');
  const [method, setMethod] = useState<DerivationMethod>('equal_per_unit');
  const [rounding, setRounding] = useState<'nearest_100' | 'none'>('nearest_100');
  const [fundsHeld, setFundsHeld] = useState('');
  const [shown, setShown] = useState<DerivationPreview | null>(null);
  const body = () => ({
    startMonth,
    tenureMonths: Number(tenure),
    method,
    rounding,
    ...(fundsHeld.trim() ? { fundsHeld: fundsHeld.trim() } : {}),
  });
  const errors = fieldErrors(preview.error ?? derive.error);
  const run = (e: FormEvent) => {
    e.preventDefault();
    setShown(null);
    preview.mutate(body(), { onSuccess: setShown });
  };
  const commit = () =>
    derive.mutate(body(), {
      onSuccess: () => {
        toast.success(t('gh.plan.derived'));
        setShown(null);
      },
    });
  if (!rosterActive) return <InlineAlert tone="warning">{t('gh.plan.noRoster')}</InlineAlert>;
  return (
    <div className="flex flex-col gap-3 rounded-card border border-dashed p-3">
      <form
        onSubmit={run}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
        noValidate
      >
        <FormField
          label={t('gh.plan.startMonth')}
          error={errors['startMonth']}
          hint={hasPlan ? t('gh.plan.futureOnly') : undefined}
        >
          {(p) => (
            <Input
              {...p}
              type="month"
              value={startMonth}
              onChange={(e) => setStart(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('gh.plan.tenure')} error={errors['tenureMonths']}>
          {(p) => (
            <Input
              {...p}
              type="number"
              min={1}
              max={240}
              value={tenure}
              onChange={(e) => setTenure(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('gh.plan.method')} error={errors['method']}>
          {(p) => (
            <NativeSelect
              {...p}
              value={method}
              onChange={(e) => setMethod(e.target.value as DerivationMethod)}
            >
              {DERIVATION_METHODS.filter((m) => m !== 'custom').map((m) => (
                <option key={m} value={m}>
                  {t(METHOD[m])}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('gh.plan.rounding')}>
          {(p) => (
            <NativeSelect
              {...p}
              value={rounding}
              onChange={(e) => setRounding(e.target.value as 'none')}
            >
              <option value="nearest_100">{t('gh.plan.roundingNearest100')}</option>
              <option value="none">{t('gh.plan.roundingNone')}</option>
            </NativeSelect>
          )}
        </FormField>
        <FormField
          label={t('gh.plan.fundsHeld')}
          error={errors['fundsHeld']}
          hint={t('gh.plan.fundsHeldHint')}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={fundsHeld}
              onChange={(e) => setFundsHeld(e.target.value)}
            />
          )}
        </FormField>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-5">
          <Button type="submit" variant="outline" disabled={preview.isPending}>
            {preview.isPending ? t('state.loading') : t('gh.plan.preview')}
          </Button>
        </div>
      </form>
      {(preview.error || derive.error) && !Object.keys(errors).length ? (
        <InlineAlert tone="danger">
          {errorText(preview.error ?? derive.error, t('errors.network'))}
        </InlineAlert>
      ) : null}
      {shown ? (
        <div className="flex flex-col gap-2" aria-live="polite">
          <p className="text-sm">
            {t('gh.plan.previewLine', {
              budget: formatMoney(shown.budget, { locale }),
              held: formatMoney(shown.fundsHeld, { locale }),
              kept: formatMoney(shown.keptTotal, { locale }),
              months: shown.keptMonths,
            })}{' '}
            <strong>
              <MoneyText amount={shown.fundingTotal} locale={locale} />
            </strong>
          </p>
          <div
            role="region"
            aria-label={t('gh.plan.scrollTable')}
            // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="max-h-80 overflow-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('gh.plan.previewCaption')}</caption>
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.fund.member')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.fund.units')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.share')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.monthly')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.lastMonth')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.members.map((m) => (
                  <tr key={m.rosterId} className="border-t">
                    <td className="p-2">
                      {m.memberNo} · {m.name}
                    </td>
                    <td className="p-2 text-end tabular-nums">{m.units}</td>
                    <td className="p-2 text-end tabular-nums">
                      <MoneyText amount={m.share} locale={locale} />
                    </td>
                    <td className="p-2 text-end tabular-nums">
                      <MoneyText amount={m.monthly} locale={locale} />
                    </td>
                    <td className="p-2 text-end tabular-nums">
                      <MoneyText amount={m.last} locale={locale} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <th scope="row" colSpan={2} className="p-2 text-start">
                    {t('gh.plan.sum')}
                  </th>
                  <td colSpan={3} className="p-2 text-end tabular-nums">
                    <MoneyText amount={shown.sum} locale={locale} />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={commit} disabled={derive.isPending}>
              {derive.isPending ? t('admin.saving') : t('gh.plan.derive')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Milestones({
  projectId,
  items,
  canEdit,
}: {
  projectId: string;
  items: Milestone[];
  canEdit: boolean;
}) {
  const { t, locale } = useI18n();
  const save = useSaveMilestone(projectId);
  const remove = useDeleteMilestone(projectId);
  const [name, setName] = useState('');
  const [plannedDate, setDate] = useState('');
  const errors = fieldErrors(save.error);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !plannedDate) return;
    save.mutate(
      { name: name.trim(), plannedDate },
      {
        onSuccess: () => {
          setName('');
          setDate('');
          toast.success(t('gh.plan.milestoneSaved'));
        },
      },
    );
  };
  const reach = (m: Milestone) =>
    save.mutate(
      {
        id: m.id,
        version: m.version,
        name: m.name,
        nameBn: m.nameBn,
        plannedDate: m.plannedDate,
        reachedOn: m.reachedOn ? null : todayIn(),
      },
      { onError: (e) => toast.error(errorText(e, t('errors.network'))) },
    );
  return (
    <Section id="milestones-h" title={t('gh.plan.milestones')}>
      {items.length === 0 ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.plan.noMilestones')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((m) => (
            <li
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-sm"
            >
              <span>
                <span className="font-medium">{m.name}</span>{' '}
                <span className="text-muted-foreground">
                  {t('gh.plan.milestonePlanned', {
                    date: formatDate(m.plannedDate, { locale }),
                    n: m.tasks,
                  })}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {m.reachedOn ? (
                  <StatusBadge tone="success">
                    {t('gh.plan.reachedOn', { date: formatDate(m.reachedOn, { locale }) })}
                  </StatusBadge>
                ) : null}
                {canEdit ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => reach(m)}
                      disabled={save.isPending}
                    >
                      {m.reachedOn ? t('gh.plan.notReached') : t('gh.plan.markReached')}
                    </Button>
                    {m.tasks === 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          remove.mutate(m.id, {
                            onError: (e) => toast.error(errorText(e, t('errors.network'))),
                          })
                        }
                        aria-label={t('gh.plan.deleteMilestone', { name: m.name })}
                      >
                        {t('gh.plan.delete')}
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          onSubmit={add}
          className="flex flex-col gap-2 rounded-card border border-dashed p-3 sm:flex-row sm:items-end"
          noValidate
        >
          <FormField label={t('gh.plan.milestoneName')} error={errors['name']} className="flex-1">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
          </FormField>
          <FormField label={t('gh.plan.plannedDate')} error={errors['plannedDate']}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={plannedDate}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </FormField>
          <Button
            type="submit"
            variant="outline"
            disabled={save.isPending || !name.trim() || !plannedDate}
          >
            {t('gh.plan.addMilestone')}
          </Button>
        </form>
      ) : null}
    </Section>
  );
}

/** Tasks and milestones by month (Gantt-like; a table so it reads well on any screen). */
function Timeline({ projectId, milestones }: { projectId: string; milestones: Milestone[] }) {
  const { t, locale } = useI18n();
  const canRead = useCan('gh.task.read');
  const board = useTaskBoard(canRead ? projectId : '');
  const tasks = useMemo(() => (canRead ? (board.data?.tasks ?? []) : []), [canRead, board.data]);
  const months = useMemo(() => {
    const all = [
      ...tasks.flatMap((x) => [x.plannedStart.slice(0, 7), x.plannedEnd.slice(0, 7)]),
      ...milestones.map((m) => m.plannedDate.slice(0, 7)),
    ].sort();
    if (!all.length) return [];
    const out: string[] = [];
    let [y, m] = all[0]!.split('-').map(Number) as [number, number];
    const last = all[all.length - 1]!;
    while (out.length < 36) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      out.push(k);
      if (k >= last) break;
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return out;
  }, [tasks, milestones]);
  if (!canRead) return null;
  return (
    <Section id="timeline-h" title={t('gh.plan.timeline')}>
      {board.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : board.error ? (
        <InlineAlert tone="warning">{errorText(board.error, t('errors.network'))}</InlineAlert>
      ) : !months.length ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.plan.noTimeline')}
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
          <table className="text-xs">
            <caption className="sr-only">{t('gh.plan.timeline')}</caption>
            <thead>
              <tr>
                <th scope="col" className="sticky start-0 bg-background p-2 text-start">
                  {t('gh.task.name')}
                </th>
                {months.map((m) => (
                  <th key={m} scope="col" className="p-1 font-normal text-muted-foreground">
                    {monthLabel(m, locale)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {milestones.map((ms) => (
                <tr key={ms.id} className="border-t">
                  <th
                    scope="row"
                    className="sticky start-0 bg-background p-2 text-start font-medium"
                  >
                    ◆ {ms.name}
                  </th>
                  {months.map((m) => (
                    <td key={m} className="p-1 text-center">
                      {ms.plannedDate.startsWith(m) ? (
                        <span className={ms.reachedOn ? 'text-success' : 'text-warning'}>◆</span>
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
              {tasks.map((x) => (
                <tr key={x.id} className="border-t">
                  <th
                    scope="row"
                    className="sticky start-0 bg-background p-2 text-start font-normal"
                  >
                    {x.name}
                  </th>
                  {months.map((m) => {
                    const on = m >= x.plannedStart.slice(0, 7) && m <= x.plannedEnd.slice(0, 7);
                    return (
                      <td key={m} className="p-1">
                        {on ? (
                          <span
                            className={`block h-3 rounded ${x.status === 'done' ? 'bg-success' : x.status === 'planned' ? 'bg-muted-foreground/40' : 'bg-primary'}`}
                          />
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- BOQ & budget editor

interface Draft {
  key: string;
  id: string | null;
  version: number | null;
  category: BoqCategory;
  code: string;
  description: string;
  unit: string;
  quantity: string;
  rate: string;
}
const draftOf = (i: BoqItem): Draft => ({
  key: i.id,
  id: i.id,
  version: i.version,
  category: i.category,
  code: i.code,
  description: i.description,
  unit: i.unit,
  quantity: i.quantity,
  rate: i.rate,
});
const QTY = /^\d{1,14}(\.\d{1,4})?$/;
const RATE = /^\d{1,16}(\.\d{1,2})?$/;

export function PlanEditor({ id }: { id: string }) {
  const plan = usePlanVersion(id);
  if (plan.isPending) return <Loading />;
  if (plan.error || !plan.data)
    return <Failed error={plan.error} retry={() => void plan.refetch()} />;
  return <Editor p={plan.data} />;
}

function Editor({ p }: { p: PlanVersionDetail }) {
  const { t, locale } = useI18n();
  const canEdit = useCan('gh.plan.edit') && p.status === 'draft';
  const canSubmit = useCan('gh.plan.submit') && p.status === 'draft';
  const canApprove = useCan('gh.plan.approve') && p.status === 'submitted';
  const used = BOQ_CATEGORIES.filter((c) => p.budget.some((b) => b.category === c));
  const [category, setCategory] = useState<BoqCategory>(used[0] ?? 'piling');
  const [compare, setCompare] = useState(false);
  const [dialog, setDialog] = useState<null | 'submit' | 'approve' | 'reject'>(null);
  const update = useUpdatePlanVersion(p.id);
  const copy = useCopyPlanBase(p.id);
  const [budget, setBudget] = useState(p.budgetTotal ?? '');
  // A saved budget (ours or someone else's) replaces what is typed.
  const [budgetOf, setBudgetOf] = useState(p.budgetTotal);
  if (budgetOf !== p.budgetTotal) {
    setBudgetOf(p.budgetTotal);
    setBudget(p.budgetTotal ?? '');
  }
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const fm = (v: string) => formatMoney(v, { locale });
  const saveBudgetTotal = (value: string | null) =>
    update.mutate(
      { version: p.version, budgetTotal: value },
      { onError: (e) => toast.error(errorText(e, t('errors.network'))) },
    );
  const lines = p.items.filter((i) => i.category === category);
  const categoryTotal = p.budget.find((b) => b.category === category)?.boqAmount ?? '0.00';
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href={`/group-housing/planning/${p.project.id}`}
            label={`${p.project.code} · ${t('gh.pick.planning')}`}
            linkComponent={Link}
          />
        }
        title={`${p.project.name} · ${t('gh.plan.vN', { n: p.versionNo })}`}
        description={
          p.changeReason ? t('gh.plan.changeLine', { reason: p.changeReason }) : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={PLAN_TONE[p.status]}>{t(PLAN_STATUS[p.status])}</StatusBadge>
            {p.basedOn ? (
              <Button type="button" variant="outline" onClick={() => setCompare(true)}>
                {t('gh.plan.compare', { n: p.basedOn.versionNo })}
              </Button>
            ) : null}
            {canSubmit ? (
              <Button
                type="button"
                onClick={() => setDialog('submit')}
                disabled={!p.reconciled}
                title={p.reconciled ? undefined : t('gh.plan.notReconciledShort')}
              >
                {t('gh.plan.submit')}
              </Button>
            ) : null}
            {canApprove ? (
              <>
                <Button type="button" variant="outline" onClick={() => setDialog('reject')}>
                  {t('gh.plan.reject')}
                </Button>
                <Button type="button" onClick={() => setDialog('approve')} disabled={!p.reconciled}>
                  {t('gh.plan.approve')}
                </Button>
              </>
            ) : null}
          </div>
        }
      />
      {p.status !== 'draft' ? (
        <InlineAlert tone={p.status === 'rejected' ? 'danger' : 'info'}>
          {p.status === 'rejected'
            ? t('gh.plan.rejectedBanner', { comment: p.reviewComment ?? '' })
            : p.status === 'approved'
              ? t('gh.plan.approvedBanner', {
                  date: p.approvedOn ? formatDate(p.approvedOn, { locale }) : '',
                })
              : t('gh.plan.readOnlyBanner', { status: t(PLAN_STATUS[p.status]) })}{' '}
          {p.status === 'approved' ? (
            <Link
              href={`/group-housing/planning/${p.project.id}`}
              className="underline underline-offset-2"
            >
              {t('gh.plan.deriveLink')}
            </Link>
          ) : null}
        </InlineAlert>
      ) : null}
      <div
        role="status"
        className={`sticky top-0 z-10 flex flex-col gap-1 rounded-card border p-3 text-sm shadow-xs ${p.reconciled ? 'bg-background' : 'border-warning bg-warning/10'}`}
      >
        <p className="tabular-nums">
          {t('gh.plan.reconLine', {
            boq: fm(p.boqTotal),
            contingency: fm(p.contingencyTotal),
            total: fm(p.computedTotal),
          })}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          {canEdit ? (
            <FormField label={t('gh.plan.budgetAgreed')} className="w-56">
              {(f) => (
                <Input
                  {...f}
                  inputMode="decimal"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  onBlur={() => {
                    const v = budget.trim();
                    if (v === (p.budgetTotal ?? '')) return;
                    if (v && !RATE.test(v)) {
                      toast.error(t('gh.plan.badAmount'));
                      return;
                    }
                    saveBudgetTotal(v || null);
                  }}
                />
              )}
            </FormField>
          ) : (
            <span>
              {t('gh.plan.budgetAgreed')}: {p.budgetTotal ? money(p.budgetTotal) : '—'}
            </span>
          )}
          {canEdit && !p.reconciled ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => saveBudgetTotal(p.computedTotal)}
            >
              {t('gh.plan.useComputed')}
            </Button>
          ) : null}
          <span className={p.reconciled ? 'text-success' : 'text-warning'}>
            {p.reconciled
              ? `✓ ${t('gh.plan.reconciled')}`
              : p.budgetTotal === null
                ? t('gh.plan.enterBudget')
                : t('gh.plan.notReconciled', { difference: p.difference ?? '0.00' })}
          </span>
          {p.diff ? (
            <span className="ms-auto text-muted-foreground">
              {t('gh.plan.vsBase', {
                n: p.diff.against.versionNo,
                delta: formatMoney(p.diff.delta, { locale }),
                pct: p.diff.deltaPct ?? '—',
              })}
            </span>
          ) : null}
        </div>
      </div>
      {p.items.length === 0 && canEdit ? (
        <EmptyState
          title={t('gh.boq.empty')}
          description={
            p.basedOn ? t('gh.boq.emptyCopy', { n: p.basedOn.versionNo }) : t('gh.boq.emptyHelp')
          }
          action={
            p.basedOn ? (
              <Button type="button" onClick={() => copy.mutate()} disabled={copy.isPending}>
                {t('gh.boq.copy', { n: p.basedOn.versionNo })}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {canEdit ? (
        <InlineAlert tone="info" className="md:hidden">
          {t('gh.boq.phoneHint')}
        </InlineAlert>
      ) : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label={t('gh.boq.categories')} className="flex flex-col gap-1">
          <label className="lg:hidden">
            <span className="sr-only">{t('gh.boq.categories')}</span>
            <NativeSelect
              value={category}
              onChange={(e) => setCategory(e.target.value as BoqCategory)}
            >
              {BOQ_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(CATEGORY[c])}
                </option>
              ))}
            </NativeSelect>
          </label>
          <ul className="hidden flex-col gap-1 lg:flex">
            {BOQ_CATEGORIES.filter((c) => canEdit || used.includes(c)).map((c) => {
              const b = p.budget.find((x) => x.category === c);
              return (
                <li key={c}>
                  <button
                    type="button"
                    onClick={() => setCategory(c)}
                    aria-current={c === category ? 'true' : undefined}
                    className={`flex w-full justify-between gap-2 rounded-control px-2 py-1.5 text-start text-sm ${c === category ? 'bg-muted font-medium' : 'hover:bg-muted/60'}`}
                  >
                    <span className="break-words">{t(CATEGORY[c])}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {b ? money(b.boqAmount) : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <BoqLines
          plan={p}
          category={category}
          lines={lines}
          total={categoryTotal}
          canEdit={canEdit}
        />
      </div>
      <BudgetTable plan={p} canEdit={canEdit} />
      {compare && p.diff ? (
        <Sheet open onOpenChange={(o) => (o ? undefined : setCompare(false))}>
          <SheetContent
            closeLabel={t('shell.nav.close')}
            className="w-full overflow-y-auto sm:max-w-lg"
          >
            <SheetHeader>
              <SheetTitle>
                {t('gh.plan.diffTitle', { a: p.versionNo, b: p.diff.against.versionNo })}
              </SheetTitle>
            </SheetHeader>
            <DiffView diff={p.diff} />
          </SheetContent>
        </Sheet>
      ) : null}
      {dialog ? <PlanDialog p={p} action={dialog} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function DiffView({ diff }: { diff: NonNullable<PlanVersionDetail['diff']> }) {
  const { t, locale } = useI18n();
  const money = (v: string | null) => (v ? <MoneyText amount={v} locale={locale} /> : '—');
  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      {diff.categories.length === 0 ? <p>{t('gh.plan.noDiff')}</p> : null}
      <ul className="flex flex-col gap-2">
        {diff.categories.map((c) => (
          <li key={c.category} className="rounded-card border p-2">
            <p className="font-medium">
              {t(CATEGORY[c.category])}: {money(c.after)} ← {money(c.before)} ({money(c.delta)})
            </p>
            <p className="text-xs text-muted-foreground">
              {t('gh.plan.diffCounts', { added: c.added, removed: c.removed, changed: c.changed })}
            </p>
            <ul className="mt-1 flex flex-col gap-1">
              {diff.lines
                .filter((l) => l.category === c.category)
                .map((l) => (
                  <li key={`${l.code}-${l.kind}`} className="text-xs">
                    <strong>{l.code}</strong> {l.description} —{' '}
                    {l.kind === 'added'
                      ? t('gh.plan.lineAdded')
                      : l.kind === 'removed'
                        ? t('gh.plan.lineRemoved')
                        : t('gh.plan.lineChanged', {
                            qa: l.quantityAfter ?? '',
                            qb: l.quantityBefore ?? '',
                            ra: l.rateAfter ?? '',
                            rb: l.rateBefore ?? '',
                          })}
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="font-semibold">
        {t('gh.plan.diffTotal')}: {money(diff.totalAfter)} ← {money(diff.totalBefore)} (
        {money(diff.delta)}
        {diff.deltaPct ? `, ${diff.deltaPct}%` : ''})
      </p>
    </div>
  );
}

function BoqLines({
  plan,
  category,
  lines,
  total,
  canEdit,
}: {
  plan: PlanVersionDetail;
  category: BoqCategory;
  lines: BoqItem[];
  total: string;
  canEdit: boolean;
}) {
  const { t, locale } = useI18n();
  const save = useSaveBoqItem(plan.id);
  const remove = useDeleteBoqItem(plan.id);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, Record<string, string>>>({});
  const [saving, setSaving] = useState<string | null>(null);
  // Fresh server rows replace the drafts of saved lines; new unsaved rows stay.
  const [source, setSource] = useState<{ lines: BoqItem[]; category: BoqCategory } | null>(null);
  if (!source || source.lines !== lines || source.category !== category) {
    setSource({ lines, category });
    setDrafts((old) => [
      ...lines.map(draftOf),
      ...old.filter((d) => !d.id && d.category === category),
    ]);
  }
  const addLine = () =>
    setDrafts((d) => [
      ...d,
      {
        key: `new-${Date.now()}`,
        id: null,
        version: null,
        category,
        code: '',
        description: '',
        unit: '',
        quantity: '',
        rate: '',
      },
    ]);
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      if (e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        addLine();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const put = (key: string, field: keyof Draft, value: string) =>
    setDrafts((d) => d.map((x) => (x.key === key ? { ...x, [field]: value } : x)));
  const commit = (d: Draft) => {
    const original = lines.find((l) => l.id === d.id);
    const same =
      original &&
      original.code === d.code &&
      original.description === d.description &&
      original.unit === d.unit &&
      Number(original.quantity) === Number(d.quantity) &&
      Number(original.rate) === Number(d.rate);
    if (same) return;
    const errs: Record<string, string> = {};
    if (!d.code.trim()) errs['code'] = t('form.required');
    if (!d.description.trim()) errs['description'] = t('form.required');
    if (!d.unit.trim()) errs['unit'] = t('form.required');
    if (!QTY.test(d.quantity.trim())) errs['quantity'] = t('gh.boq.badQty');
    if (!RATE.test(d.rate.trim())) errs['rate'] = t('gh.boq.badRate');
    // An untouched new row waits until it is filled in.
    if (!d.id && Object.keys(errs).length === 5) return;
    setRowErrors((r) => ({ ...r, [d.key]: errs }));
    if (Object.keys(errs).length) return;
    setSaving(d.key);
    save.mutate(
      {
        ...(d.id ? { id: d.id, version: d.version } : {}),
        category: d.category,
        code: d.code.trim(),
        description: d.description.trim(),
        unit: d.unit.trim(),
        quantity: d.quantity.trim(),
        rate: d.rate.trim(),
      },
      {
        onSuccess: () => {
          setSaving(null);
          if (!d.id) setDrafts((x) => x.filter((y) => y.key !== d.key));
        },
        onError: (e) => {
          setSaving(null);
          if (isApiError(e) && e.code === 'VERSION_CONFLICT') toast.error(t('gh.boq.conflict'));
          setRowErrors((r) => ({
            ...r,
            [d.key]: {
              ...fieldErrors(e),
              ...(fieldErrors(e)['code'] ? {} : { row: errorText(e, t('errors.network')) }),
            },
          }));
        },
      },
    );
  };
  const rows = drafts.filter((d) => d.category === category);
  const errCount = Object.values(rowErrors).reduce((a, r) => a + Object.keys(r).length, 0);
  return (
    <Section
      id="boq-h"
      title={t('gh.boq.title', { category: t(CATEGORY[category]), n: lines.length })}
      actions={
        canEdit ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {saving ? t('admin.saving') : save.isSuccess ? t('gh.boq.saved') : ''}
              {errCount ? ` · ${t('gh.boq.errors', { n: errCount })}` : ''}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={addLine}
              aria-keyshortcuts="A"
            >
              {t('gh.boq.addLine')}
            </Button>
          </div>
        ) : null
      }
    >
      {rows.length === 0 ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.boq.noLines')}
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
            <caption className="sr-only">{t('gh.boq.caption')}</caption>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('gh.boq.code')}
                </th>
                <th scope="col" className="p-2 text-start">
                  {t('gh.boq.description')}
                </th>
                <th scope="col" className="p-2 text-start">
                  {t('gh.boq.unit')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.boq.qty')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.boq.rate')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.boq.amount')}
                </th>
                {canEdit ? (
                  <th scope="col" className="p-2">
                    <span className="sr-only">{t('gh.plan.delete')}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const item = lines.find((l) => l.id === d.id);
                const err = rowErrors[d.key] ?? {};
                const cell = (
                  field: 'code' | 'description' | 'unit' | 'quantity' | 'rate',
                  cls: string,
                ) =>
                  canEdit ? (
                    <Input
                      aria-label={`${t(`gh.boq.${field === 'quantity' ? 'qty' : field}` as MessageKey)}${item ? ` ${item.code}` : ''}`}
                      aria-invalid={err[field] ? true : undefined}
                      title={err[field]}
                      className={`h-8 ${cls} ${err[field] ? 'border-danger' : ''}`}
                      inputMode={field === 'quantity' || field === 'rate' ? 'decimal' : undefined}
                      value={d[field]}
                      onChange={(e) => put(d.key, field, e.target.value)}
                      onBlur={(e) => {
                        const row = e.currentTarget.closest('tr');
                        // Save when focus leaves the row (row-level autosave).
                        setTimeout(() => {
                          if (!row?.contains(document.activeElement))
                            commit({ ...d, [field]: e.target.value });
                        }, 0);
                      }}
                    />
                  ) : (
                    <span className={cls}>{d[field]}</span>
                  );
                return (
                  <tr key={d.key} className="border-t align-top">
                    <td className="p-1 w-24">{cell('code', '')}</td>
                    <td className="p-1 min-w-48">
                      {cell('description', '')}
                      {err['row'] ? <p className="text-xs text-danger">{err['row']}</p> : null}
                      {err['code'] && d.code ? (
                        <p className="text-xs text-danger">{err['code']}</p>
                      ) : null}
                    </td>
                    <td className="p-1 w-20">{cell('unit', '')}</td>
                    <td className="p-1 w-28 text-end">
                      {cell('quantity', 'text-end tabular-nums')}
                    </td>
                    <td className="p-1 w-32 text-end">{cell('rate', 'text-end tabular-nums')}</td>
                    <td className="p-2 text-end tabular-nums">
                      {item ? <MoneyText amount={item.amount} locale={locale} /> : '—'}
                      {item?.change && item.change !== 'same' ? (
                        <span className="ms-1 text-xs text-info">
                          {item.change === 'added' ? t('gh.plan.lineAdded') : '● Δ'}
                        </span>
                      ) : null}
                    </td>
                    {canEdit ? (
                      <td className="p-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={t('gh.boq.deleteLine', { code: d.code || '—' })}
                          onClick={() =>
                            d.id && d.version !== null
                              ? remove.mutate(
                                  { itemId: d.id, version: d.version },
                                  {
                                    onError: (e) => toast.error(errorText(e, t('errors.network'))),
                                  },
                                )
                              : setDrafts((x) => x.filter((y) => y.key !== d.key))
                          }
                        >
                          ✕
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t font-semibold">
                <th scope="row" colSpan={5} className="p-2 text-start">
                  {t('gh.boq.categoryTotal')}
                </th>
                <td className="p-2 text-end tabular-nums">
                  <MoneyText amount={total} locale={locale} />
                </td>
                {canEdit ? <td /> : null}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Section>
  );
}

function BudgetTable({ plan, canEdit }: { plan: PlanVersionDetail; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const save = useSaveBudget(plan.id);
  const [pcts, setPcts] = useState<Record<string, string>>({});
  const [all, setAll] = useState('');
  const [pctsOf, setPctsOf] = useState<PlanVersionDetail['budget'] | null>(null);
  if (pctsOf !== plan.budget) {
    setPctsOf(plan.budget);
    setPcts(Object.fromEntries(plan.budget.map((b) => [b.category, b.contingencyPct])));
  }
  const PCT = /^\d{1,2}(\.\d{1,2})?$/;
  const bad = Object.entries(pcts)
    .filter(([, v]) => !PCT.test(v) || Number(v) > 50)
    .map(([k]) => k);
  const dirty = plan.budget.some(
    (b) => Number(pcts[b.category] ?? b.contingencyPct) !== Number(b.contingencyPct),
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (bad.length) return;
    save.mutate(
      {
        version: plan.version,
        lines: plan.budget.map((b) => ({
          category: b.category,
          contingencyPct: pcts[b.category] ?? b.contingencyPct,
        })),
      },
      {
        onSuccess: () => toast.success(t('gh.plan.budgetSaved')),
        onError: (er) => toast.error(errorText(er, t('errors.network'))),
      },
    );
  };
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  return (
    <Section
      id="budget-h"
      title={t('gh.plan.budgetByCategory')}
      actions={
        canEdit && plan.budget.length ? (
          <div className="flex items-end gap-2">
            <FormField label={t('gh.plan.samePct')} className="w-28">
              {(f) => (
                <Input
                  {...f}
                  inputMode="decimal"
                  value={all}
                  onChange={(e) => setAll(e.target.value)}
                />
              )}
            </FormField>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!PCT.test(all)}
              onClick={() => setPcts(Object.fromEntries(plan.budget.map((b) => [b.category, all])))}
            >
              {t('gh.plan.applyAll')}
            </Button>
          </div>
        ) : null
      }
    >
      {plan.budget.length === 0 ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.plan.noBudget')}
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <div
            role="region"
            aria-label={t('gh.plan.scrollTable')}
            // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="relative overflow-x-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('gh.plan.budgetByCategory')}</caption>
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.boq.category')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.boq')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.contingencyPct')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.contingency')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.plan.total')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {plan.budget.map((b) => (
                  <tr key={b.category} className="border-t">
                    <th scope="row" className="p-2 text-start font-normal">
                      {t(CATEGORY[b.category])}
                    </th>
                    <td className="p-2 text-end tabular-nums">{money(b.boqAmount)}</td>
                    <td className="p-1 text-end">
                      {canEdit ? (
                        <Input
                          aria-label={t('gh.plan.pctOf', { category: t(CATEGORY[b.category]) })}
                          aria-invalid={bad.includes(b.category) || undefined}
                          className="ms-auto h-8 w-20 text-end tabular-nums"
                          inputMode="decimal"
                          value={pcts[b.category] ?? ''}
                          onChange={(e) => setPcts((x) => ({ ...x, [b.category]: e.target.value }))}
                        />
                      ) : (
                        `${b.contingencyPct}%`
                      )}
                    </td>
                    <td className="p-2 text-end tabular-nums">{money(b.contingency)}</td>
                    <td className="p-2 text-end tabular-nums">{money(b.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <th scope="row" className="p-2 text-start">
                    {t('gh.plan.total')}
                  </th>
                  <td className="p-2 text-end tabular-nums">{money(plan.boqTotal)}</td>
                  <td />
                  <td className="p-2 text-end tabular-nums">{money(plan.contingencyTotal)}</td>
                  <td className="p-2 text-end tabular-nums">{money(plan.computedTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {bad.length ? <InlineAlert tone="danger">{t('gh.plan.badPct')}</InlineAlert> : null}
          {canEdit ? (
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="outline"
                disabled={!dirty || !!bad.length || save.isPending}
              >
                {save.isPending ? t('admin.saving') : t('gh.plan.saveContingency')}
              </Button>
            </div>
          ) : null}
        </form>
      )}
    </Section>
  );
}

function PlanDialog({
  p,
  action,
  onClose,
}: {
  p: PlanVersionDetail;
  action: 'submit' | 'approve' | 'reject';
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const run = usePlanTransition(p.id);
  const [text, setText] = useState(action === 'submit' ? (p.changeReason ?? '') : '');
  const needs = action === 'reject' || (action === 'submit' && p.versionNo > 1);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (needs && text.trim().length < (action === 'reject' ? 3 : 1)) return;
    run.mutate(
      action === 'submit'
        ? { action, version: p.version, changeReason: text.trim() }
        : { action, version: p.version, comment: text.trim() },
      {
        onSuccess: () => {
          toast.success(
            t(
              action === 'submit'
                ? 'gh.plan.submitted'
                : action === 'approve'
                  ? 'gh.plan.approved'
                  : 'gh.plan.rejected',
            ),
          );
          onClose();
        },
      },
    );
  };
  const title = t(
    action === 'submit'
      ? 'gh.plan.submitTitle'
      : action === 'approve'
        ? 'gh.plan.approveTitle'
        : 'gh.plan.rejectTitle',
    { n: p.versionNo },
  );
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            {t('gh.plan.budgetAgreed')}:{' '}
            <MoneyText amount={p.budgetTotal ?? p.computedTotal} locale={locale} />
            {p.diff
              ? ` · ${t('gh.plan.vsBase', { n: p.diff.against.versionNo, delta: formatMoney(p.diff.delta, { locale }), pct: p.diff.deltaPct ?? '—' })}`
              : ''}
          </p>
          {action === 'submit' ? (
            <p className="text-xs text-muted-foreground">{t('gh.plan.submitHelp')}</p>
          ) : null}
          <FormField
            label={action === 'submit' ? t('gh.plan.changeReason') : t('gh.plan.comment')}
            error={needs && run.isError ? errorText(run.error, '') : undefined}
            hint={needs ? t('form.required') : undefined}
          >
            {(f) => (
              <Textarea {...f} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
            )}
          </FormField>
          {run.error ? (
            <InlineAlert tone="danger">{errorText(run.error, t('errors.network'))}</InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('security.cancel')}
            </Button>
            <Button
              type="submit"
              variant={action === 'reject' ? 'destructive' : 'default'}
              disabled={run.isPending || (needs && !text.trim())}
            >
              {title}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Asks for a reason (≥ 3 characters) before a cancel / un-fund / reject. */
export function ReasonDialog({
  title,
  label,
  confirm,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  label: string;
  confirm: string;
  busy: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const short = reason.trim().length < 3;
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!short) onConfirm(reason.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <FormField label={label} hint={t('gh.plan.reasonHint')}>
            {(f) => (
              <Textarea
                {...f}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
          {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('security.cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={busy || short}>
              {confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
