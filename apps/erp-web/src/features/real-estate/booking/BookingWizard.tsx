'use client';
// Booking wizard (wireframe re-booking-wizard.md, Approved; P5-07, P5-08). Six steps: Unit,
// Applicants, Price, Payment plan, Documents, Review — with a summary panel. The draft is saved
// on every step change and every 20 s while there are unsaved edits; the unit stays held for it
// ("Held (draft)" in the grid). Confirm checks the draft (`…/ready`) and runs the `confirm`
// transition: a discount above the limit or an edited schedule waits for approval (inbox).
// Keyboard: Alt+← / Alt+→ change step; the step heading takes focus.
import {
  isApiError,
  useBookingReady,
  useBookingTransition,
  useLookupSearch,
  usePaymentPlans,
  useUpdateBooking,
} from '@nexus/api-client';
import {
  type BookingDetail,
  Decimal,
  ENTERED_DUE_TYPES,
  type EnteredDueType,
  type ScheduleRowInput,
  type UpdateBookingRequest,
} from '@nexus/contracts';
import { formatDateTime, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  ConfirmDialog,
  FormField,
  InlineAlert,
  Input,
  LookupInput,
  MoneyText,
  NativeSelect,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { useFormLabels } from '../../metadata/labels';
import { AttachmentsTab } from '../../metadata/RecordTabs';
import { ApplicantDialog } from './ApplicantDialog';
import { DUE_TYPE_KEYS, ScheduleTable, sumOf } from './ScheduleTable';

const STEP_KEYS: MessageKey[] = [
  're.wizard.step.unit',
  're.wizard.step.applicants',
  're.wizard.step.price',
  're.wizard.step.plan',
  're.wizard.step.documents',
  're.wizard.step.review',
];
const AMOUNT = /^\d{1,14}(\.\d{1,4})?$/;
const AUTOSAVE_MS = 20_000;

type Applicant = { partyId: string; role: 'primary' | 'co_applicant'; name: string };
type NomineeRow = { name: string; relation: string; sharePercent: string };

export function BookingWizard({ booking: b }: { booking: BookingDetail }) {
  const { t, locale } = useI18n();
  const update = useUpdateBooking(b.id);
  const ready = useBookingReady(b.id);
  const transition = useBookingTransition(b.id);
  const [step, setStep] = useState(Math.min(Math.max(b.step, 1), 6));
  const [pending, setPending] = useState<Omit<UpdateBookingRequest, 'version'>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dirty = Object.keys(pending).length > 0;

  // Saves run one after another, each with the version the previous one returned (a blur save
  // and a step change right after it must not race each other into a 409).
  const versionRef = useRef(b.version);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    versionRef.current = Math.max(versionRef.current, b.version);
  }, [b.version]);
  const save = useCallback(
    (extra: Omit<UpdateBookingRequest, 'version'> = {}) => {
      const body = { ...pending, ...extra };
      if (!Object.keys(body).length)
        return queueRef.current
          .catch(() => undefined)
          .then(() => ({ ...b, version: versionRef.current }));
      setPending({});
      const run = queueRef.current
        .catch(() => undefined)
        .then(() => update.mutateAsync({ version: versionRef.current, ...body }))
        .then((out) => {
          versionRef.current = out.version;
          return out;
        })
        .catch((e: unknown) => {
          setPending((p) => ({ ...body, ...p }));
          toast.error(isApiError(e) ? e.message : t('errors.network'));
          throw e;
        });
      queueRef.current = run;
      return run;
    },
    [pending, update, b, t],
  );

  // Autosave every 20 s while there are unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => void save().catch(() => undefined), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [dirty, save]);

  const go = useCallback(
    (to: number) => {
      const next = Math.min(Math.max(to, 1), 6);
      void save({ step: next }).catch(() => undefined);
      setStep(next);
      requestAnimationFrame(() => headingRef.current?.focus());
    },
    [save],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(step + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(step - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, step]);

  const edit = (patch: Omit<UpdateBookingRequest, 'version'>) =>
    setPending((p) => ({ ...p, ...patch }));

  const confirm = async () => {
    try {
      const latest = await save();
      await ready.mutateAsync(latest.version);
      const out = await transition.mutateAsync({ transition: 'confirm' });
      setConfirmOpen(false);
      toast.success(
        out.outcome === 'pending' ? t('re.wizard.sentForApproval') : t('re.wizard.confirmed'),
      );
    } catch (e) {
      setConfirmOpen(false);
      if (isApiError(e) && e.details?.length) {
        const first = b.issues.find((i) => i.path === e.details![0]!.path);
        if (first) setStep(first.step);
      }
      toast.error(isApiError(e) ? e.message : t('errors.network'));
    }
  };

  const issuesFor = (s: number) => b.issues.filter((i) => i.step === s);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <nav aria-label={t('re.wizard.steps')}>
          <ol className="flex flex-wrap gap-1">
            {STEP_KEYS.map((key, i) => {
              const n = i + 1;
              const problems = issuesFor(n).length;
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => go(n)}
                    aria-current={n === step ? 'step' : undefined}
                    className={`rounded-control border px-3 py-1.5 text-sm ${
                      n === step ? 'border-primary bg-primary text-primary-foreground' : 'bg-card'
                    }`}
                  >
                    {n}. {t(key)}
                    {problems ? (
                      <span className="ms-1 text-xs">
                        ({t('re.wizard.problems', { count: problems })})
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <section aria-labelledby="wizard-step-heading" className="flex flex-col gap-4">
          <h2
            id="wizard-step-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-semibold outline-none"
          >
            {t('re.wizard.stepOf', { n: step, of: 6, name: t(STEP_KEYS[step - 1]!) })}
          </h2>
          {issuesFor(step).length ? (
            <InlineAlert tone="warning">
              <ul className="list-inside list-disc">
                {issuesFor(step).map((i) => (
                  <li key={i.code}>{i.message}</li>
                ))}
              </ul>
            </InlineAlert>
          ) : null}

          {step === 1 ? <UnitStep b={b} /> : null}
          {step === 2 ? <ApplicantsStep b={b} pending={pending} edit={edit} /> : null}
          {step === 3 ? <PriceStep b={b} pending={pending} edit={edit} save={save} /> : null}
          {step === 4 ? <PlanStep b={b} pending={pending} edit={edit} save={save} /> : null}
          {step === 5 ? <DocumentsStep b={b} pending={pending} edit={edit} /> : null}
          {step === 6 ? <ReviewStep b={b} save={save} go={go} /> : null}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <Button
            type="button"
            variant="outline"
            disabled={step === 1}
            onClick={() => go(step - 1)}
          >
            {t('re.wizard.back')}
          </Button>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {update.isPending
              ? t('re.wizard.saving')
              : dirty
                ? t('re.wizard.unsaved')
                : t('re.wizard.saved')}
          </span>
          {step < 6 ? (
            <Button type="button" onClick={() => go(step + 1)}>
              {t('re.wizard.next')}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={b.issues.length > 0 || update.isPending}
              onClick={() => setConfirmOpen(true)}
            >
              {b.needsApproval ? t('re.wizard.sendForApproval') : t('re.wizard.confirm')}
            </Button>
          )}
        </div>
      </div>

      <Summary b={b} />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('re.wizard.confirmTitle', { code: b.unit.code })}
        description={
          b.needsApproval
            ? t('re.wizard.confirmApproval')
            : t('re.wizard.confirmText', {
                code: b.unit.code,
                name: b.applicants.find((a) => a.role === 'primary')?.name ?? '',
              })
        }
        confirmLabel={b.needsApproval ? t('re.wizard.sendForApproval') : t('re.wizard.confirm')}
        cancelLabel={t('entity.cancel')}
        onConfirm={confirm}
      />
      <span className="sr-only" aria-live="polite">
        {b.hold?.status === 'active'
          ? t('re.wizard.heldUntil', { until: formatDateTime(b.hold.expiresAt, { locale }) })
          : ''}
      </span>
    </div>
  );
}

function Summary({ b }: { b: BookingDetail }) {
  const { t, locale } = useI18n();
  const primary = b.applicants.find((a) => a.role === 'primary');
  const row = (label: string, value: ReactNode) => (
    <div className="flex justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-end">{value}</dd>
    </div>
  );
  return (
    <aside
      aria-label={t('re.wizard.summary')}
      className="flex h-fit flex-col gap-3 rounded-card border bg-card p-4 text-sm lg:sticky lg:top-4"
    >
      <h2 className="font-semibold">{t('re.wizard.summary')}</h2>
      <dl className="flex flex-col gap-1.5">
        {row(t('re.wizard.project'), b.project.name)}
        {row(t('re.wizard.unit'), b.unit.code)}
        {row(t('re.wizard.applicant'), primary?.name ?? '—')}
        {b.agent ? row(t('re.wizard.agent'), b.agent.name) : null}
        {row(t('re.panel.total'), <MoneyText amount={b.price.total} locale={locale} />)}
        {new Decimal(b.discountAmount).gt(0)
          ? row(t('re.wizard.discount'), <MoneyText amount={b.discountAmount} locale={locale} />)
          : null}
        {row(t('re.wizard.netPrice'), <MoneyText amount={b.amount} locale={locale} />)}
        {b.vat
          ? row(
              t('re.wizard.vat', { pct: formatNumber(Number(b.vat.pct), { locale }) }),
              <MoneyText amount={b.vat.amount} locale={locale} />,
            )
          : null}
        {row(t('re.wizard.bookingMoney'), <MoneyText amount={b.bookingMoney} locale={locale} />)}
      </dl>
      {b.needsApproval ? (
        <StatusBadge tone="warning">{t('re.wizard.needsApproval')}</StatusBadge>
      ) : null}
      {b.hold?.status === 'active' ? (
        <p className="text-xs text-muted-foreground">
          {t('re.wizard.heldUntil', { until: formatDateTime(b.hold.expiresAt, { locale }) })}
        </p>
      ) : null}
    </aside>
  );
}

function UnitStep({ b }: { b: BookingDetail }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3 text-sm">
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.project')}</dt>
          <dd className="font-medium">{b.project.name}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.unit')}</dt>
          <dd className="font-medium">
            {b.unit.code}
            {b.unit.floorLabel ? ` · ${t('re.grid.floorN', { floor: b.unit.floorLabel })}` : ''}
            {b.unit.sizeSft ? ` · ${b.unit.sizeSft} ${t('re.grid.sft')}` : ''}
          </dd>
        </div>
      </dl>
      <p className="text-muted-foreground">{t('re.wizard.unitHint')}</p>
      <div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/real-estate/availability?project=${b.project.id}`}>
            {t('re.wizard.changeUnit')}
          </Link>
        </Button>
      </div>
    </div>
  );
}

type StepProps = {
  b: BookingDetail;
  pending: Omit<UpdateBookingRequest, 'version'>;
  edit: (p: Omit<UpdateBookingRequest, 'version'>) => void;
};

function ApplicantsStep({ b, pending, edit }: StepProps) {
  const { t } = useI18n();
  const search = useLookupSearch();
  const formLabels = useFormLabels();
  const [dialog, setDialog] = useState(false);
  const [names, setNames] = useState<Record<string, string>>(() =>
    Object.fromEntries(b.applicants.map((a) => [a.partyId, a.name])),
  );
  const applicants: Applicant[] = (
    pending.applicants ?? b.applicants.map((a) => ({ partyId: a.partyId, role: a.role }))
  ).map((a) => ({ ...a, name: names[a.partyId] ?? '' }));
  const nominees: NomineeRow[] = (pending.nominees ?? b.nominees).map((n) => ({
    name: n.name,
    relation: n.relation,
    sharePercent: n.sharePercent,
  }));
  const setApplicants = (list: Applicant[]) =>
    edit({ applicants: list.map(({ partyId, role }) => ({ partyId, role })) });
  const add = (id: string, name: string) => {
    setNames((n) => ({ ...n, [id]: name }));
    if (applicants.some((a) => a.partyId === id)) return;
    setApplicants([
      ...applicants,
      { partyId: id, name, role: applicants.length ? 'co_applicant' : 'primary' },
    ]);
  };
  const share = nominees.reduce(
    (s, n) => s.plus(AMOUNT.test(n.sharePercent) ? n.sharePercent : 0),
    new Decimal(0),
  );

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="applicants-h" className="flex flex-col gap-2">
        <h3 id="applicants-h" className="font-medium">
          {t('re.wizard.applicants')}
        </h3>
        {applicants.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('re.wizard.noApplicants')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {applicants.map((a) => (
              <li
                key={a.partyId}
                className="flex flex-wrap items-center gap-2 rounded-control border p-2 text-sm"
              >
                <span className="font-medium">{a.name}</span>
                <label className="ms-auto flex items-center gap-1">
                  <input
                    type="radio"
                    name="primary"
                    checked={a.role === 'primary'}
                    onChange={() =>
                      setApplicants(
                        applicants.map((x) => ({
                          ...x,
                          role: x.partyId === a.partyId ? 'primary' : 'co_applicant',
                        })),
                      )
                    }
                  />
                  {t('re.wizard.primary')}
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const rest = applicants.filter((x) => x.partyId !== a.partyId);
                    if (a.role === 'primary' && rest[0]) rest[0] = { ...rest[0], role: 'primary' };
                    setApplicants(rest);
                  }}
                >
                  {t('re.wizard.remove')}
                  <span className="sr-only"> {a.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <FormField label={t('re.wizard.findApplicant')} className="min-w-64 flex-1">
            {(p) => (
              <LookupInput
                id={p.id}
                describedBy={p['aria-describedby']}
                value={null}
                search={(q) => search('core_admin.party', q)}
                onChange={(id, option) => {
                  if (id && option) add(id, option.title);
                }}
                labels={formLabels}
              />
            )}
          </FormField>
          <Button type="button" variant="outline" onClick={() => setDialog(true)}>
            {t('re.applicant.new')}
          </Button>
        </div>
        <ApplicantDialog
          open={dialog}
          onOpenChange={setDialog}
          onPicked={(a) => add(a.id, a.name)}
        />
      </section>

      <section aria-labelledby="nominees-h" className="flex flex-col gap-2">
        <h3 id="nominees-h" className="font-medium">
          {t('re.wizard.nominees')}
        </h3>
        {nominees.map((n, i) => (
          <fieldset
            key={i}
            className="grid gap-2 rounded-control border p-2 sm:grid-cols-[1fr_1fr_7rem_auto]"
          >
            <legend className="sr-only">{t('re.wizard.nomineeN', { n: i + 1 })}</legend>
            {(['name', 'relation', 'sharePercent'] as const).map((k) => (
              <FormField
                key={k}
                label={
                  k === 'name'
                    ? t('re.wizard.nomineeName')
                    : k === 'relation'
                      ? t('re.wizard.relation')
                      : t('re.wizard.share')
                }
              >
                {(p) => (
                  <Input
                    {...p}
                    value={n[k]}
                    inputMode={k === 'sharePercent' ? 'decimal' : undefined}
                    onChange={(e) =>
                      edit({
                        nominees: nominees.map((x, j) =>
                          j === i ? { ...x, [k]: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </FormField>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-end"
              onClick={() => edit({ nominees: nominees.filter((_, j) => j !== i) })}
            >
              {t('re.wizard.remove')}
              <span className="sr-only"> {n.name}</span>
            </Button>
          </fieldset>
        ))}
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              edit({
                nominees: [
                  ...nominees,
                  { name: '', relation: '', sharePercent: nominees.length ? '0' : '100' },
                ],
              })
            }
          >
            {t('re.wizard.addNominee')}
          </Button>
          {nominees.length ? (
            <span className={`text-sm ${share.eq(100) ? 'text-muted-foreground' : 'text-danger'}`}>
              {t('re.wizard.shareTotal', { total: share.toString() })}
            </span>
          ) : null}
        </div>
      </section>
    </div>
  );
}

type SaveFn = (extra?: Omit<UpdateBookingRequest, 'version'>) => Promise<BookingDetail>;

function PriceStep({ b, pending, edit, save }: StepProps & { save: SaveFn }) {
  const { t, locale } = useI18n();
  const kind = pending.discountKind ?? b.discountKind;
  const value =
    pending.discountValue !== undefined ? (pending.discountValue ?? '') : (b.discountValue ?? '');
  const reason =
    pending.discountReason !== undefined
      ? (pending.discountReason ?? '')
      : (b.discountReason ?? '');
  const valueError =
    kind !== 'none' && value && !AMOUNT.test(value) ? t('re.hold.moneyInvalid') : null;
  const line = (label: string, amount: string) => (
    <div className="flex justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">
        <MoneyText amount={amount} locale={locale} />
      </dd>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-col gap-1.5 rounded-card border p-3">
        {line(t('re.panel.base'), b.price.base)}
        {b.price.premiums.map((p) => (
          <div key={`${p.ruleId}-${p.label}`}>{line(p.label, p.amount)}</div>
        ))}
        {new Decimal(b.price.parking).gt(0) ? line(t('re.panel.parking'), b.price.parking) : null}
        {new Decimal(b.price.utility).gt(0) ? line(t('re.panel.utility'), b.price.utility) : null}
        {new Decimal(b.price.other).gt(0) ? line(t('re.panel.other'), b.price.other) : null}
        <div className="border-t pt-1.5 font-semibold">
          {line(t('re.panel.total'), b.price.total)}
        </div>
      </dl>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t('re.wizard.discountKind')}>
          {(p) => (
            <NativeSelect
              {...p}
              value={kind}
              onChange={(e) => {
                const k = e.target.value as 'none' | 'amount' | 'percent';
                void save({
                  discountKind: k,
                  ...(k === 'none' ? { discountValue: null } : {}),
                }).catch(() => undefined);
              }}
            >
              <option value="none">{t('re.wizard.discountNone')}</option>
              <option value="amount">{t('re.wizard.discountAmount')}</option>
              <option value="percent">{t('re.wizard.discountPercent')}</option>
            </NativeSelect>
          )}
        </FormField>
        {kind !== 'none' ? (
          <FormField
            label={kind === 'percent' ? t('re.wizard.discountPct') : t('re.wizard.discountTk')}
            error={valueError}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={value}
                onChange={(e) => edit({ discountValue: e.target.value || null })}
                onBlur={() => {
                  if (!valueError) void save().catch(() => undefined);
                }}
              />
            )}
          </FormField>
        ) : null}
      </div>
      {kind !== 'none' ? (
        <FormField label={t('re.wizard.discountReason')}>
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              value={reason}
              onChange={(e) => edit({ discountReason: e.target.value })}
              onBlur={() => void save().catch(() => undefined)}
            />
          )}
        </FormField>
      ) : null}
      {b.needsApproval && new Decimal(b.discountAmount).gt(b.discountApprovalAbove) ? (
        <InlineAlert tone="info">
          {t('re.wizard.discountNeedsApproval', {
            limit: new Decimal(b.discountApprovalAbove).toFixed(0),
          })}
        </InlineAlert>
      ) : null}
      <AgentField b={b} save={save} />
      <dl className="flex flex-col gap-1 rounded-card bg-muted/40 p-3">
        {line(t('re.wizard.discount'), b.discountAmount)}
        <div className="font-semibold">{line(t('re.wizard.netPrice'), b.amount)}</div>
        <p className="text-xs text-muted-foreground">
          {locale === 'bn' ? b.amountInWords.bn : b.amountInWords.en}
        </p>
        {b.vat ? (
          <>
            {line(
              t('re.wizard.vat', { pct: formatNumber(Number(b.vat.pct), { locale }) }),
              b.vat.amount,
            )}
            <p className="text-xs text-muted-foreground">{t('re.wizard.vatNote')}</p>
          </>
        ) : null}
      </dl>
    </div>
  );
}

/** The agent who brought the customer (P5-13): commission is made when the booking is confirmed. */
function AgentField({ b, save }: { b: BookingDetail; save: SaveFn }) {
  const { t } = useI18n();
  const search = useLookupSearch();
  const formLabels = useFormLabels();
  return (
    <FormField label={t('re.wizard.agent')} hint={t('re.wizard.agentHint')}>
      {(p) => (
        <LookupInput
          id={p.id}
          describedBy={p['aria-describedby']}
          value={b.agent?.id ?? null}
          title={b.agent?.name ?? null}
          search={(q) => search('core_admin.party', q)}
          onChange={(id) => void save({ agentId: id }).catch(() => undefined)}
          labels={formLabels}
        />
      )}
    </FormField>
  );
}

function PlanStep({ b, pending, edit, save }: StepProps & { save: SaveFn }) {
  const { t, locale } = useI18n();
  const plans = usePaymentPlans(b.project.id);
  const custom = pending.schedule !== undefined ? pending.schedule !== null : b.scheduleCustom;
  const rows: ScheduleRowInput[] =
    (pending.schedule ?? null) ||
    b.schedule.flatMap((r) =>
      r.dueType === 'vat'
        ? []
        : [
            {
              dueType: r.dueType,
              label: r.label,
              dueDate: r.dueDate,
              milestoneKey: r.milestoneKey,
              amount: r.amount,
            },
          ],
    );
  const total = sumOf(
    rows.map((r) => ({ amount: AMOUNT.test(String(r.amount)) ? String(r.amount) : '0' })),
  );
  const off = new Decimal(b.amount).minus(total);
  const setRow = (i: number, patch: Partial<ScheduleRowInput>) =>
    edit({ schedule: rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  return (
    <div className="flex flex-col gap-4">
      <FormField label={t('re.wizard.plan')}>
        {(p) => (
          <NativeSelect
            {...p}
            value={b.planId ?? ''}
            disabled={plans.isPending}
            onChange={(e) =>
              void save({ planId: e.target.value || null, schedule: null }).catch(() => undefined)
            }
          >
            <option value="">{t('re.wizard.choosePlan')}</option>
            {(plans.data ?? []).map((pl) => (
              <option key={pl.id} value={pl.id}>
                {locale === 'bn' && pl.nameBn ? pl.nameBn : pl.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
      {b.scheduleError && !custom ? (
        <InlineAlert tone="danger">{b.scheduleError}</InlineAlert>
      ) : null}
      {!custom ? (
        <>
          {b.schedule.length ? (
            <ScheduleTable rows={b.schedule} caption={t('re.wizard.schedulePreview')} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('re.wizard.noSchedule')}</p>
          )}
          {b.schedule.length ? (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => edit({ schedule: rows })}
              >
                {t('re.wizard.editSchedule')}
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <InlineAlert tone="info">{t('re.wizard.editedNeedsApproval')}</InlineAlert>
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('re.wizard.editSchedule')}</caption>
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="px-2 py-1 text-start font-medium">
                    {t('re.schedule.due')}
                  </th>
                  <th scope="col" className="px-2 py-1 text-start font-medium">
                    {t('re.schedule.date')}
                  </th>
                  <th scope="col" className="px-2 py-1 text-end font-medium">
                    {t('re.schedule.amount')}
                  </th>
                  <th scope="col" className="px-2 py-1">
                    <span className="sr-only">{t('re.wizard.remove')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-2 py-1">
                      <NativeSelect
                        aria-label={t('re.wizard.rowType', { n: i + 1 })}
                        value={r.dueType}
                        onChange={(e) => setRow(i, { dueType: e.target.value as EnteredDueType })}
                      >
                        {ENTERED_DUE_TYPES.map((d) => (
                          <option key={d} value={d}>
                            {t(DUE_TYPE_KEYS[d])}
                          </option>
                        ))}
                      </NativeSelect>
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        type="date"
                        aria-label={t('re.wizard.rowDate', { n: i + 1 })}
                        value={r.dueDate ?? ''}
                        onChange={(e) => setRow(i, { dueDate: e.target.value || null })}
                      />
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        inputMode="decimal"
                        className="text-end"
                        aria-label={t('re.wizard.rowAmount', { n: i + 1 })}
                        value={String(r.amount)}
                        onChange={(e) => setRow(i, { amount: e.target.value })}
                      />
                    </td>
                    <td className="px-2 py-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => edit({ schedule: rows.filter((_, j) => j !== i) })}
                      >
                        {t('re.wizard.remove')}
                        <span className="sr-only"> {t('re.wizard.rowN', { n: i + 1 })}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                edit({
                  schedule: [
                    ...rows,
                    {
                      dueType: 'installment',
                      dueDate: null,
                      amount: off.gt(0) ? off.toFixed(2) : '0',
                    },
                  ],
                })
              }
            >
              {t('re.wizard.addRow')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void save({ schedule: null }).catch(() => undefined)}
            >
              {t('re.wizard.backToPlan')}
            </Button>
            <Button type="button" size="sm" onClick={() => void save().catch(() => undefined)}>
              {t('re.wizard.saveSchedule')}
            </Button>
            <span
              role="status"
              className={`ms-auto text-sm ${off.isZero() ? 'text-muted-foreground' : 'text-danger'}`}
            >
              {off.isZero()
                ? t('re.wizard.sumOk')
                : t('re.wizard.sumOff', { diff: off.abs().toFixed(2) })}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function DocumentsStep({ b, pending, edit }: StepProps) {
  const { t } = useI18n();
  const missing = pending.documentsMissing ?? b.documentsMissing;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t('re.wizard.documentsHint')}</p>
      <AttachmentsTab entityKey="real_estate.booking" id={b.id} canWrite />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={missing}
          onChange={(e) => edit({ documentsMissing: e.target.checked })}
        />
        {t('re.wizard.documentsMissing')}
      </label>
    </div>
  );
}

function ReviewStep({ b, save, go }: { b: BookingDetail; save: SaveFn; go: (n: number) => void }) {
  const { t, locale } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      {b.priceChanged ? (
        <InlineAlert tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t('re.wizard.priceChanged')} <MoneyText amount={b.price.total} locale={locale} /> →{' '}
              <MoneyText amount={b.currentTotal} locale={locale} />
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() => void save({ acceptPrice: true }).catch(() => undefined)}
            >
              {t('re.wizard.acceptPrice')}
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {b.issues.length ? (
        <InlineAlert tone="danger">
          <p className="font-medium">{t('re.wizard.fixFirst')}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {b.issues.map((i) => (
              <li key={i.code}>
                <button type="button" className="underline" onClick={() => go(i.step)}>
                  {t(STEP_KEYS[i.step - 1]!)}: {i.message}
                </button>
              </li>
            ))}
          </ul>
        </InlineAlert>
      ) : (
        <InlineAlert tone="success">
          {b.needsApproval ? t('re.wizard.readyApproval') : t('re.wizard.readyConfirm')}
        </InlineAlert>
      )}
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.applicants')}</dt>
          <dd>{b.applicants.map((a) => a.name).join(', ') || '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.nominees')}</dt>
          <dd>{b.nominees.map((n) => `${n.name} (${n.sharePercent}%)`).join(', ') || '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.netPrice')}</dt>
          <dd>
            <MoneyText amount={b.amount} locale={locale} />
          </dd>
        </div>
        {b.vat ? (
          <div>
            <dt className="text-muted-foreground">
              {t('re.wizard.vat', { pct: formatNumber(Number(b.vat.pct), { locale }) })}
            </dt>
            <dd>
              <MoneyText amount={b.vat.amount} locale={locale} />
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.documents')}</dt>
          <dd>{b.documentsMissing ? t('re.wizard.documentsLater') : t('re.wizard.documentsOk')}</dd>
        </div>
      </dl>
      {b.schedule.length ? (
        <ScheduleTable rows={b.schedule} caption={t('re.wizard.schedulePreview')} />
      ) : null}
    </div>
  );
}
