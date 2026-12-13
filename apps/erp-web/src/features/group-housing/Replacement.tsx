'use client';
// Defaults & replacement (P5b-10, wireframe gh-replacement-wizard): the defaulters board of a
// project, the replacement wizard (outgoing member → incoming member → settlement preview
// recalculated on the server → review & submit) and the replacement page (approve or reject,
// refunds from the joint account, the transfer checklist and the settlement statement print).
import {
  isApiError,
  useCan,
  useCreateReplacement,
  useDefaulters,
  useLookupSearch,
  usePaySettlementRefund,
  useRecord,
  useReplacement,
  useReplacementAction,
  useReplacementPreview,
  useTickChecklist,
} from '@nexus/api-client';
import {
  type ReplacementDetail,
  type ReplacementInput,
  type ReplacementPreview,
  type ReplacementStatus,
  todayIn,
  type TransferChecklistItem,
} from '@nexus/contracts';
import { formatDate, formatMoney, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  LookupInput,
  MoneyText,
  NativeSelect,
  PageHeader,
  Skeleton,
  StatusBadge,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { useFormLabels } from '../metadata/labels';
import {
  errorText,
  Failed,
  fieldErrors,
  Loading,
  ProjectTabs,
  ReasonDialog,
  Section,
} from './Planning';

export const REP_STATUS: Record<ReplacementStatus, MessageKey> = {
  draft: 'gh.rep.stDraft',
  submitted: 'gh.rep.stSubmitted',
  approved: 'gh.rep.stApproved',
  rejected: 'gh.rep.stRejected',
  settled: 'gh.rep.stSettled',
  cancelled: 'gh.rep.stCancelled',
};
const REP_TONE: Record<ReplacementStatus, 'neutral' | 'info' | 'success' | 'danger' | 'warning'> = {
  draft: 'neutral',
  submitted: 'info',
  approved: 'warning',
  rejected: 'danger',
  settled: 'success',
  cancelled: 'neutral',
};
const CHECK_ITEM: Record<TransferChecklistItem, MessageKey> = {
  documents: 'gh.rep.ckDocuments',
  dues_cleared: 'gh.rep.ckDues',
  noc: 'gh.rep.ckNoc',
  signature_outgoing: 'gh.rep.ckSignOut',
  signature_incoming: 'gh.rep.ckSignIn',
  signature_committee: 'gh.rep.ckSignCommittee',
  registration: 'gh.rep.ckRegistration',
};
const ACCOUNT: Record<string, MessageKey> = {
  'gh.member_deposits': 'gh.rep.accDeposits',
  'gh.refund_payable': 'gh.rep.accRefund',
  'gh.forfeiture_income': 'gh.rep.accForfeiture',
};

// ---------------------------------------------------------------- defaulters board

export function DefaultersPage({ projectId }: { projectId: string }) {
  const { t, locale } = useI18n();
  const board = useDefaulters(projectId);
  const canCreate = useCan('gh.replacement.create');
  if (board.isPending) return <Loading />;
  if (board.error || !board.data)
    return <Failed error={board.error} retry={() => void board.refetch()} />;
  const b = board.data;
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/replacement"
            label={t('gh.pick.replacement')}
            linkComponent={Link}
          />
        }
        title={t('gh.rep.boardTitle', { name: b.project.name })}
        description={t('gh.rep.rule', {
          months: b.rule.months,
          amount: b.rule.amount ? formatMoney(b.rule.amount, { locale }) : '—',
        })}
        actions={
          canCreate ? (
            <Button asChild>
              <Link href={`/group-housing/replacements/new?project=${projectId}`}>
                {t('gh.rep.new')}
              </Link>
            </Button>
          ) : null
        }
      />
      <ProjectTabs projectId={projectId} current="replacement" />
      <Section
        id="def-h"
        title={t('gh.rep.defaulters', {
          n: b.defaulters.filter((d) => d.status === 'defaulter').length,
        })}
      >
        <p className="text-sm text-muted-foreground">{t('gh.rep.upToDate', { n: b.upToDate })}</p>
        {b.defaulters.length === 0 ? (
          <p className="rounded-card border p-3 text-sm text-muted-foreground">
            {t('gh.rep.noDefaulters')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {b.defaulters.map((d) => (
              <li
                key={d.rosterId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-sm"
              >
                <span className="flex flex-col gap-1">
                  <span className="font-medium">
                    {d.memberNo} · {d.name}{' '}
                    {d.phone ? <span className="text-muted-foreground">· {d.phone}</span> : null}
                  </span>
                  <span className="text-muted-foreground">
                    {t('gh.rep.overdueLine', { months: d.overdueMonths, units: d.units })} ·{' '}
                    {money(d.overdueAmount)}
                    {d.defaulterSince
                      ? ` · ${t('gh.rep.since', { date: formatDate(d.defaulterSince, { locale }) })}`
                      : ''}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge tone={d.status === 'defaulter' ? 'danger' : 'warning'}>
                    {t(d.status === 'defaulter' ? 'gh.rep.defaulter' : 'gh.rep.overdue')}
                  </StatusBadge>
                  {d.replacement ? (
                    <Link
                      href={`/group-housing/replacements/${d.replacement.id}`}
                      className="underline underline-offset-2"
                    >
                      {d.replacement.docNo}
                    </Link>
                  ) : canCreate ? (
                    <Button asChild size="sm" variant="outline">
                      <Link
                        href={`/group-housing/replacements/new?project=${projectId}&roster=${d.rosterId}`}
                      >
                        {t('gh.rep.replace')}
                      </Link>
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="reps-h" title={t('gh.rep.list')}>
        {b.replacements.length === 0 ? (
          <p className="rounded-card border p-3 text-sm text-muted-foreground">
            {t('gh.rep.noReplacements')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {b.replacements.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-sm"
              >
                <Link
                  href={`/group-housing/replacements/${r.id}`}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {r.docNo} · {r.outgoing.memberNo} {r.outgoing.name} → {r.incoming.memberNo}{' '}
                  {r.incoming.name}
                </Link>
                <StatusBadge tone={REP_TONE[r.status as ReplacementStatus] ?? 'neutral'}>
                  {t(REP_STATUS[r.status as ReplacementStatus] ?? 'gh.rep.stDraft')}
                </StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- wizard

const STEPS: MessageKey[] = ['gh.rep.step1', 'gh.rep.step2', 'gh.rep.step3', 'gh.rep.step4'];

export function ReplacementWizard() {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const projectId = params.get('project') ?? '';
  const search = useLookupSearch();
  const labels = useFormLabels();
  const preview = useReplacementPreview(projectId);
  const create = useCreateReplacement(projectId);
  const [step, setStep] = useState(0);
  const [rosterId, setRosterId] = useState<string | null>(params.get('roster'));
  const [memberId, setMemberId] = useState<string | null>(null);
  const [units, setUnits] = useState('');
  const [effectiveOn, setEffective] = useState(todayIn());
  const [payMode, setPayMode] = useState<'joint_account' | 'direct'>('joint_account');
  const [refundCount, setRefundCount] = useState('1');
  const [shown, setShown] = useState<ReplacementPreview | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const roster = useRecord('group_housing.roster', rosterId);
  const member = useRecord('group_housing.member', memberId);
  const input = (): ReplacementInput | null =>
    rosterId && memberId
      ? {
          outgoingRosterId: rosterId,
          incomingMemberId: memberId,
          ...(units.trim() ? { units: Number(units) } : {}),
          effectiveOn,
          payMode,
          refundCount: Math.max(1, Number(refundCount) || 1),
        }
      : null;
  // Every change on the settlement step recalculates on the server (debounced).
  useEffect(() => {
    if (step < 2) return;
    const body = input();
    if (!body) return;
    const timer = setTimeout(
      () => preview.mutate(body, { onSuccess: setShown, onError: () => setShown(null) }),
      400,
    );
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, rosterId, memberId, units, effectiveOn, payMode, refundCount]);
  useEffect(() => heading.current?.focus(), [step]);
  if (!projectId)
    return (
      <EmptyState
        headingLevel={1}
        title={t('gh.rep.noProject')}
        description={t('gh.pick.replacementHelp')}
      />
    );
  const errors = fieldErrors(preview.error ?? create.error);
  const canNext =
    step === 0
      ? Boolean(rosterId)
      : step === 1
        ? Boolean(memberId && effectiveOn)
        : step === 2
          ? Boolean(shown)
          : true;
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const fm = (v: string) => formatMoney(v, { locale });
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const rosterTitle = roster.data ? text(roster.data.data['display_name']) : null;
  const memberTitle = member.data
    ? `${text(member.data.data['member_no'])} · ${member.data.titles['party_id']?.[text(member.data.data['party_id'])] ?? ''}`
    : null;
  const submit = () => {
    const body = input();
    if (!body) return;
    create.mutate(body, {
      onSuccess: (r) => {
        toast.success(t('gh.rep.saved', { no: r.docNo }));
        router.push(`/group-housing/replacements/${r.id}`);
      },
    });
  };
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href={`/group-housing/replacement/${projectId}`}
            label={t('gh.pick.replacement')}
            linkComponent={Link}
          />
        }
        title={t('gh.rep.wizardTitle')}
      />
      <InlineAlert tone="info" className="md:hidden">
        {t('gh.rep.phoneHint')}
      </InlineAlert>
      <ol className="flex flex-wrap gap-2 text-sm" aria-label={t('gh.rep.steps')}>
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              disabled={i > step}
              onClick={() => setStep(i)}
              aria-current={i === step ? 'step' : undefined}
              className={`rounded-full border px-3 py-1 ${i === step ? 'border-primary font-medium' : i < step ? 'text-success' : 'text-muted-foreground'}`}
            >
              {i + 1}. {t(s)}
            </button>
          </li>
        ))}
      </ol>
      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <section aria-labelledby="step-h" className="flex flex-col gap-3 rounded-card border p-4">
          <h2
            id="step-h"
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold outline-none"
          >
            {t(STEPS[step]!)}
          </h2>
          {step === 0 ? (
            <>
              <FormField
                label={t('gh.rep.outgoing')}
                error={errors['outgoingRosterId']}
                hint={t('gh.rep.outgoingHint')}
              >
                {(p) => (
                  <LookupInput
                    id={p.id}
                    describedBy={p['aria-describedby']}
                    value={rosterId}
                    title={rosterTitle}
                    search={(q) => search('group_housing.roster', q)}
                    onChange={(id) => setRosterId(id)}
                    labels={labels}
                  />
                )}
              </FormField>
              <FormField
                label={t('gh.rep.units')}
                error={errors['units']}
                hint={t('gh.rep.unitsHint')}
              >
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    min={1}
                    value={units}
                    onChange={(e) => setUnits(e.target.value)}
                    className="w-32"
                  />
                )}
              </FormField>
            </>
          ) : null}
          {step === 1 ? (
            <>
              <FormField
                label={t('gh.rep.incoming')}
                error={errors['incomingMemberId']}
                hint={t('gh.rep.incomingHint')}
              >
                {(p) => (
                  <LookupInput
                    id={p.id}
                    describedBy={p['aria-describedby']}
                    value={memberId}
                    title={memberTitle}
                    search={(q) => search('group_housing.member', q)}
                    onChange={(id) => setMemberId(id)}
                    labels={labels}
                  />
                )}
              </FormField>
              <Button asChild variant="link" size="sm" className="self-start px-0">
                <Link href="/group-housing/members/new">{t('gh.rep.registerNew')}</Link>
              </Button>
              <FormField label={t('gh.rep.effective')} error={errors['effectiveOn']}>
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    value={effectiveOn}
                    onChange={(e) => setEffective(e.target.value)}
                    className="w-48"
                  />
                )}
              </FormField>
            </>
          ) : null}
          {step === 2 ? (
            <>
              <fieldset className="flex flex-col gap-1 text-sm">
                <legend className="font-medium">{t('gh.rep.payMode')}</legend>
                {(['joint_account', 'direct'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="payMode"
                      checked={payMode === m}
                      onChange={() => setPayMode(m)}
                    />
                    {t(m === 'direct' ? 'gh.rep.payDirect' : 'gh.rep.payJoint')}
                  </label>
                ))}
              </fieldset>
              {payMode === 'joint_account' ? (
                <FormField label={t('gh.rep.refundCount')}>
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      min={1}
                      max={36}
                      value={refundCount}
                      onChange={(e) => setRefundCount(e.target.value)}
                      className="w-32"
                    />
                  )}
                </FormField>
              ) : null}
              {preview.isPending && !shown ? <Skeleton className="h-40 w-full" /> : null}
              {preview.error ? (
                <InlineAlert tone="danger">
                  {errorText(preview.error, t('gh.rep.previewError'))}{' '}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const b = input();
                      if (b) preview.mutate(b, { onSuccess: setShown });
                    }}
                  >
                    {t('state.error.retry')}
                  </Button>
                </InlineAlert>
              ) : null}
              {shown ? <Figures p={shown} /> : null}
            </>
          ) : null}
          {step === 3 && shown ? (
            <>
              <Figures p={shown} />
              <p className="text-sm text-muted-foreground">{t('gh.rep.submitHelp')}</p>
              {create.error && !Object.keys(errors).length ? (
                <InlineAlert tone="danger">
                  {errorText(create.error, t('errors.network'))}
                </InlineAlert>
              ) : null}
            </>
          ) : null}
          <div className="flex justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={step === 0}
              onClick={() => setStep((s) => s - 1)}
            >
              {t('gh.rep.back')}
            </Button>
            {step < 3 ? (
              <Button type="button" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
                {t('gh.rep.continue')}
              </Button>
            ) : (
              <Button type="button" onClick={submit} disabled={create.isPending}>
                {create.isPending ? t('admin.saving') : t('gh.rep.saveDraft')}
              </Button>
            )}
          </div>
        </section>
        <aside
          aria-label={t('gh.rep.summary')}
          className="flex h-fit flex-col gap-2 rounded-card border p-3 text-sm lg:sticky lg:top-2"
        >
          <h2 className="font-semibold">{t('gh.rep.summary')}</h2>
          <p>
            {t('gh.rep.outgoing')}: {shown?.outgoing.name ?? rosterTitle ?? '—'}
          </p>
          <p>
            {t('gh.rep.incoming')}: {shown?.incoming.name ?? memberTitle ?? '—'}
          </p>
          {shown ? (
            <>
              <p>{t('gh.rep.unitsLine', { n: shown.units })}</p>
              <p>
                {t('gh.rep.effective')}: {formatDate(shown.effectiveOn, { locale })}
              </p>
              <p aria-live="polite">
                {t('gh.rep.refundOwed')}: {money(shown.figures.refundOwed)}
              </p>
              <p>
                {t('gh.rep.incomingPays')}: {fm(shown.figures.incomingPays)}
              </p>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function Figures({ p }: { p: ReplacementPreview }) {
  const { t, locale } = useI18n();
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const f = p.figures;
  const row = (label: string, v: string, strong = false) => (
    <div className="flex justify-between gap-4">
      <dt>{label}</dt>
      <dd className={`tabular-nums ${strong ? 'font-semibold' : ''}`}>{money(v)}</dd>
    </div>
  );
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        {p.outgoing.memberNo} · {p.outgoing.name} · {t('gh.rep.unitsLine', { n: p.outgoing.units })}
        {p.outgoing.entitlement ? ` · ${p.outgoing.entitlement}` : ''}
        {p.outgoing.status === 'defaulter' ? (
          <StatusBadge tone="danger" className="ms-2">
            {t('gh.rep.defaulter')}
          </StatusBadge>
        ) : null}
      </p>
      <dl className="flex flex-col gap-1">
        {row(t('gh.rep.paidIn'), f.paidIn)}
        {row(`− ${t('gh.rep.forfeiture')}`, f.forfeiture)}
        {row(`− ${t('gh.rep.adminFee')}`, f.adminFee)}
        {row(t('gh.rep.refundOwed'), f.refundOwed, true)}
        {Number(f.directPayment) > 0 ? row(t('gh.rep.directPayment'), f.directPayment) : null}
        {row(t('gh.rep.dues'), f.duesTransferred)}
        {f.futureMonths > 0 ? (
          <div className="flex justify-between gap-4">
            <dt>{t('gh.rep.future', { n: f.futureMonths })}</dt>
            <dd className="tabular-nums">{money(f.futureAmount)}</dd>
          </div>
        ) : null}
        {row(t('gh.rep.incomingPays'), f.incomingPays, true)}
      </dl>
      {f.refunds.length > 1 ? (
        <p className="text-muted-foreground">
          {t('gh.rep.refundPlan', {
            n: f.refunds.length,
            first: formatDate(f.refunds[0]!.dueOn, { locale }),
          })}
        </p>
      ) : null}
      {f.postings.length ? (
        <div>
          <p className="font-medium">{t('gh.rep.postings')}</p>
          <ul className="text-xs">
            {f.postings.map((x, i) => (
              <li key={i}>
                {x.side === 'debit' ? t('gh.rep.dr') : t('gh.rep.cr')}{' '}
                {t(ACCOUNT[x.account] ?? 'gh.rep.accDeposits')}
                {x.party ? ` — ${x.party}` : ''} {formatMoney(x.amount, { locale })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- replacement page

export function ReplacementPage({ id }: { id: string }) {
  const rep = useReplacement(id);
  if (rep.isPending) return <Loading />;
  if (rep.error || !rep.data) return <Failed error={rep.error} retry={() => void rep.refetch()} />;
  return <ReplacementView r={rep.data} />;
}

function ReplacementView({ r }: { r: ReplacementDetail }) {
  const { t, locale } = useI18n();
  const act = useReplacementAction(r.id);
  const pay = usePaySettlementRefund(r.id);
  const tick = useTickChecklist(r.id);
  const canSubmit = useCan('gh.replacement.submit');
  const canApprove = useCan('gh.replacement.approve');
  const canUpdate = useCan('gh.replacement.update');
  const canPay = useCan('gh.settlement.update');
  const canTick = useCan('gh.transfer_checklist.complete');
  const [reason, setReason] = useState<null | 'reject' | 'cancel'>(null);
  const [accountId, setAccountId] = useState(r.accounts[0]?.id ?? '');
  const run = (action: 'submit' | 'approve', ok: MessageKey) =>
    act.mutate(
      { action, version: r.version },
      {
        onSuccess: () => toast.success(t(ok)),
        onError: (e) => toast.error(errorText(e, t('errors.network'))),
      },
    );
  return (
    <div className="flex flex-col gap-4 pb-16 md:pb-0">
      <PageHeader
        breadcrumbs={
          <BackLink
            href={`/group-housing/replacement/${r.project.id}`}
            label={t('gh.pick.replacement')}
            linkComponent={Link}
          />
        }
        title={t('gh.rep.pageTitle', { no: r.docNo })}
        description={`${r.outgoing.memberNo} ${r.outgoing.name} → ${r.incoming.memberNo} ${r.incoming.name} · ${formatDate(r.effectiveOn, { locale })}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={REP_TONE[r.status]}>{t(REP_STATUS[r.status])}</StatusBadge>
            {(r.status === 'draft' || r.status === 'rejected') && canSubmit ? (
              <Button
                type="button"
                onClick={() => run('submit', 'gh.rep.submitted')}
                disabled={act.isPending}
              >
                {t('gh.rep.submit')}
              </Button>
            ) : null}
            {['draft', 'submitted', 'rejected'].includes(r.status) && canUpdate ? (
              <Button type="button" variant="ghost" onClick={() => setReason('cancel')}>
                {t('gh.rep.cancel')}
              </Button>
            ) : null}
          </div>
        }
      />
      {r.comment ? (
        <InlineAlert tone={r.status === 'rejected' ? 'danger' : 'info'}>{r.comment}</InlineAlert>
      ) : null}
      {r.status === 'submitted' && canApprove ? (
        <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t bg-background p-2 md:static md:border-0 md:p-0">
          <Button
            type="button"
            className="flex-1 md:flex-none"
            onClick={() => run('approve', 'gh.rep.approved')}
            disabled={act.isPending}
          >
            {t('gh.rep.approve')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="flex-1 md:flex-none"
            onClick={() => setReason('reject')}
          >
            {t('gh.plan.reject')}
          </Button>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section id="fig-h" title={t('gh.rep.settlement')}>
          <div className="rounded-card border p-3">
            <Figures p={r} />
            {r.voucher ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {t('gh.rep.voucher', { no: r.voucher.docNo })}
              </p>
            ) : null}
            {r.settlement ? (
              <div className="mt-2 flex gap-2">
                {(['en', 'bn'] as const).map((l) => (
                  <Button
                    key={l}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      window.open(
                        `/api/v1/print/gh_settlement_statement/group_housing.settlement/${r.settlement!.id}/preview?locale=${l}`,
                        '_blank',
                        'noopener',
                      )
                    }
                  >
                    {t(l === 'en' ? 'gh.rep.printEn' : 'gh.rep.printBn')}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        </Section>
        {r.settlement ? (
          <Section id="ref-h" title={t('gh.rep.refunds')}>
            {r.settlement.refunds.length === 0 ? (
              <p className="rounded-card border p-3 text-sm text-muted-foreground">
                {t('gh.rep.noRefunds')}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {canPay && r.settlement.refunds.some((x) => !x.paidOn) ? (
                  <FormField label={t('gh.task.paidFrom')} className="w-64">
                    {(p) => (
                      <NativeSelect
                        {...p}
                        value={accountId}
                        onChange={(e) => setAccountId(e.target.value)}
                      >
                        {r.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} · {a.name}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </FormField>
                ) : null}
                <ul className="flex flex-col gap-2">
                  {r.settlement.refunds.map((x) => (
                    <li
                      key={x.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-sm"
                    >
                      <span>
                        {t('gh.rep.refundN', { n: x.seq, date: formatDate(x.dueOn, { locale }) })} ·{' '}
                        <MoneyText amount={x.amount} locale={locale} />
                      </span>
                      {x.paidOn ? (
                        <StatusBadge tone="success">
                          {t('gh.rep.paidOn', { date: formatDate(x.paidOn, { locale }) })}
                        </StatusBadge>
                      ) : canPay ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pay.isPending || !accountId}
                          onClick={() =>
                            pay.mutate(
                              { refundId: x.id, date: todayIn(), accountId },
                              {
                                onSuccess: () => toast.success(t('gh.rep.refundPaid')),
                                onError: (e) => toast.error(errorText(e, t('errors.network'))),
                              },
                            )
                          }
                        >
                          {t('gh.rep.payRefund')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>
        ) : null}
      </div>
      {r.checklist.length ? (
        <Section id="ck-h" title={t('gh.rep.checklist')}>
          <ul className="flex flex-col gap-1 rounded-card border p-3">
            {r.checklist.map((c) => (
              <li key={c.item}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={Boolean(c.doneOn)}
                    disabled={!canTick || r.status !== 'approved' || tick.isPending}
                    onChange={(e) =>
                      tick.mutate(
                        { item: c.item, done: e.target.checked },
                        { onError: (er) => toast.error(errorText(er, t('errors.network'))) },
                      )
                    }
                  />
                  {t(CHECK_ITEM[c.item])}
                  {c.doneOn ? (
                    <span className="text-xs text-muted-foreground">
                      · {formatDate(c.doneOn, { locale })}
                    </span>
                  ) : null}
                </label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t('gh.rep.checklistHelp')}</p>
        </Section>
      ) : null}
      {reason ? (
        <ReasonDialog
          title={t(reason === 'reject' ? 'gh.rep.rejectTitle' : 'gh.rep.cancelTitle')}
          label={t('gh.plan.comment')}
          confirm={t(reason === 'reject' ? 'gh.plan.reject' : 'gh.rep.cancel')}
          busy={act.isPending}
          error={act.error && isApiError(act.error) ? act.error.message : null}
          onClose={() => setReason(null)}
          onConfirm={(comment) =>
            act.mutate(
              { action: reason, version: r.version, comment },
              { onSuccess: () => setReason(null) },
            )
          }
        />
      ) : null}
    </div>
  );
}
