'use client';
// Sale 360° actions after the sale (P5-11, P5-12): waive a late fee or charge, transfer to new
// applicants, cancel with refund (also from a booking), and the registration and handover cards.
// Requests that need approval go to the approvals inbox (the toast says so); amounts are worked
// out on the server (preview), never summed here except to show what a refund plan adds up to.
import {
  isApiError,
  useCan,
  useCancellationPreview,
  useCompleteRegistration,
  useCreateCancellation,
  useCreateTransfer,
  useCreateWaiver,
  useLookupSearch,
  useRecordTransition,
  useStartHandover,
  useStartRegistration,
  useUpdateHandover,
  useUpdateRegistration,
} from '@nexus/api-client';
import {
  type CreateCancellationRequest,
  Decimal,
  type Handover,
  type Registration,
  type SaleDetail,
  type ScheduleLine,
  todayIn,
} from '@nexus/contracts';
import { formatDate, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Input,
  LookupInput,
  MoneyText,
  NativeSelect,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import { type FormEvent, useState } from 'react';

import { useFormLabels } from '../../metadata/labels';
import { PrintMenu } from '../../print/PrintMenu';
import { ApplicantDialog } from '../booking/ApplicantDialog';

const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;
const errorText = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);
const doneOrPending = (status: number | undefined, t: (k: MessageKey) => string) =>
  status === 202 ? t('re.after.sentForApproval') : t('re.after.done');

/** After the request record is created: run its transition (`approve`, `apply`, …). */
function useSubmit(entity: string) {
  const transition = useRecordTransition(entity);
  return async (id: string, name: string) => {
    const out = await transition.mutateAsync({ id, transition: name });
    return out.outcome === 'pending' ? 202 : 200;
  };
}

// ---------------------------------------------------------------- waiver (P5-11)

export function WaiveDialog({ due, onClose }: { due: ScheduleLine; onClose: () => void }) {
  const { t, locale } = useI18n();
  const left = new Decimal(due.amount).minus(due.paidAmount).minus(due.waivedAmount).toFixed(2);
  const create = useCreateWaiver();
  const submit = useSubmit('real_estate.waiver');
  const [amount, setAmount] = useState(left);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const errors = {
    amount:
      !AMOUNT.test(amount) || new Decimal(amount).lte(0) || new Decimal(amount).gt(left)
        ? t('re.after.waiveAmountInvalid', { left })
        : null,
    reason: !reason.trim() ? t('re.applicant.required') : null,
  };
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (errors.amount || errors.reason) return;
    setBusy(true);
    try {
      const w = await create.mutateAsync({ scheduleId: due.id!, amount, reason: reason.trim() });
      toast.success(doneOrPending(await submit(w.id, 'apply'), t));
      onClose();
    } catch (err) {
      toast.error(errorText(err, t('errors.network')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form noValidate onSubmit={(e) => void go(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.after.waiveTitle')}</DialogTitle>
            <DialogDescription>
              {t('re.after.waiveText', {
                date: due.dueDate ? formatDate(due.dueDate, { locale }) : '—',
              })}{' '}
              <MoneyText amount={left} locale={locale} />
            </DialogDescription>
          </DialogHeader>
          <FormField label={t('re.collection.amount')} error={tried ? errors.amount : null}>
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </FormField>
          <FormField label={t('re.booking.reason')} error={tried ? errors.reason : null}>
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('re.after.waive')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- transfer (P5-12)

type NewApplicant = { partyId: string; name: string; role: 'primary' | 'co_applicant' };

export function TransferDialog({ s, onClose }: { s: SaleDetail; onClose: () => void }) {
  const { t } = useI18n();
  const search = useLookupSearch();
  const formLabels = useFormLabels();
  const create = useCreateTransfer();
  const submit = useSubmit('real_estate.transfer');
  const [list, setList] = useState<NewApplicant[]>([]);
  const [newOpen, setNewOpen] = useState(false);
  const [fee, setFee] = useState('');
  const [agreementNo, setAgreementNo] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const add = (partyId: string, name: string) =>
    setList((l) =>
      l.some((a) => a.partyId === partyId)
        ? l
        : [...l, { partyId, name, role: l.length ? 'co_applicant' : 'primary' }],
    );
  const errors = {
    applicants: list.length ? null : t('re.after.transferNeedsApplicant'),
    fee: fee && !AMOUNT.test(fee) ? t('re.hold.moneyInvalid') : null,
    reason: reason.trim() ? null : t('re.applicant.required'),
  };
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    try {
      const tr = await create.mutateAsync({
        saleId: s.id,
        applicants: list.map(({ partyId, role }) => ({ partyId, role })),
        ...(fee ? { fee } : {}),
        ...(agreementNo.trim() ? { agreementNo: agreementNo.trim() } : {}),
        reason: reason.trim(),
      });
      toast.success(doneOrPending(await submit(tr.id, 'approve'), t));
      onClose();
    } catch (err) {
      toast.error(errorText(err, t('errors.network')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <form noValidate onSubmit={(e) => void go(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.after.transferTitle', { no: s.docNo })}</DialogTitle>
            <DialogDescription>{t('re.after.transferText')}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            {t('re.after.transferFrom')}: {s.applicants.map((a) => a.name).join(', ')}
          </p>
          {list.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {list.map((a) => (
                <li key={a.partyId} className="flex items-center gap-2 rounded-control border p-2">
                  <span className="font-medium">{a.name}</span>
                  <label className="ms-auto flex items-center gap-1">
                    <input
                      type="radio"
                      name="transfer-primary"
                      checked={a.role === 'primary'}
                      onChange={() =>
                        setList((l) =>
                          l.map((x) => ({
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
                      const rest = list.filter((x) => x.partyId !== a.partyId);
                      if (a.role === 'primary' && rest[0])
                        rest[0] = { ...rest[0], role: 'primary' };
                      setList(rest);
                    }}
                  >
                    {t('re.wizard.remove')}
                    <span className="sr-only"> {a.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <FormField
              label={t('re.after.transferTo')}
              className="min-w-56 flex-1"
              error={tried ? errors.applicants : null}
            >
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
            <Button type="button" variant="outline" onClick={() => setNewOpen(true)}>
              {t('re.applicant.new')}
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              label={t('re.after.transferFee')}
              hint={t('re.after.transferFeeHint')}
              error={tried ? errors.fee : null}
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                />
              )}
            </FormField>
            <FormField label={t('re.sale.agreementNo')}>
              {(p) => (
                <Input
                  {...p}
                  value={agreementNo}
                  onChange={(e) => setAgreementNo(e.target.value)}
                />
              )}
            </FormField>
          </div>
          <FormField label={t('re.booking.reason')} error={tried ? errors.reason : null}>
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('re.after.transfer')}
            </Button>
          </DialogFooter>
        </form>
        <ApplicantDialog
          open={newOpen}
          onOpenChange={setNewOpen}
          onPicked={(a) => add(a.id, a.name)}
        />
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- cancellation (P5-12)

type PlanRow = { dueDate: string; amount: string };

export function CancellationDialog({
  bookingId,
  title,
  onClose,
}: {
  bookingId: string;
  title: string;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [basis, setBasis] = useState<'percent' | 'fixed' | 'none'>('percent');
  const [value, setValue] = useState<string | null>(null);
  const [adminFee, setAdminFee] = useState<string | null>(null);
  const [unitAfter, setUnitAfter] = useState<'available' | 'blocked'>('available');
  const [reason, setReason] = useState('');
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const preview = useCancellationPreview({
    bookingId,
    forfeitureBasis: basis,
    ...(value !== null && AMOUNT.test(value) ? { forfeitureValue: value } : {}),
    ...(adminFee !== null && AMOUNT.test(adminFee) ? { adminFee } : {}),
  });
  const create = useCreateCancellation();
  const submit = useSubmit('real_estate.cancellation');
  const p = preview.data;
  const refundable = p?.refundable ?? '0.00';
  const [inThirty] = useState(() =>
    new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
  );
  const rows: PlanRow[] =
    plan ?? (new Decimal(refundable).gt(0) ? [{ dueDate: inThirty, amount: refundable }] : []);
  const planSum = rows.reduce(
    (x, r) => x.plus(AMOUNT.test(r.amount) ? r.amount : '0'),
    new Decimal(0),
  );
  const errors = {
    reason: reason.trim() ? null : t('re.applicant.required'),
    plan: planSum.eq(refundable) ? null : t('re.after.planOff', { total: refundable }),
  };
  const blocked = (p?.blockers.length ?? 0) > 0;
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!p || blocked || errors.reason || errors.plan) return;
    setBusy(true);
    try {
      const body: CreateCancellationRequest = {
        bookingId,
        reason: reason.trim(),
        unitAfter,
        forfeitureBasis: basis,
        forfeitureValue: p.forfeitureValue,
        adminFee: p.adminFee,
        refunds: rows,
      };
      const c = await create.mutateAsync(body);
      toast.success(doneOrPending(await submit(c.id, 'approve'), t));
      onClose();
    } catch (err) {
      toast.error(errorText(err, t('errors.network')));
    } finally {
      setBusy(false);
    }
  };
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-xl">
        <form noValidate onSubmit={(e) => void go(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t('re.after.cancelText')}</DialogDescription>
          </DialogHeader>
          {!p ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <>
              {blocked ? (
                <InlineAlert tone="danger">
                  <ul className="list-inside list-disc">
                    {p.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </InlineAlert>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-3">
                <FormField label={t('re.after.forfeiture')}>
                  {(f) => (
                    <NativeSelect
                      {...f}
                      value={basis}
                      onChange={(e) => {
                        setBasis(e.target.value as typeof basis);
                        setValue(null);
                      }}
                    >
                      <option value="percent">{t('re.after.forfeitPercent')}</option>
                      <option value="fixed">{t('re.after.forfeitFixed')}</option>
                      <option value="none">{t('re.after.forfeitNone')}</option>
                    </NativeSelect>
                  )}
                </FormField>
                {basis !== 'none' ? (
                  <FormField
                    label={
                      basis === 'percent' ? t('re.wizard.discountPct') : t('re.collection.amount')
                    }
                  >
                    {(f) => (
                      <Input
                        {...f}
                        inputMode="decimal"
                        value={value ?? p.forfeitureValue}
                        onChange={(e) => setValue(e.target.value)}
                      />
                    )}
                  </FormField>
                ) : null}
                <FormField label={t('re.after.adminFee')}>
                  {(f) => (
                    <Input
                      {...f}
                      inputMode="decimal"
                      value={adminFee ?? p.adminFee}
                      onChange={(e) => setAdminFee(e.target.value)}
                    />
                  )}
                </FormField>
              </div>
              <dl
                aria-live="polite"
                className="grid grid-cols-2 gap-1 rounded-card bg-muted/40 p-3 text-sm"
              >
                <dt>{t('re.after.paid')}</dt>
                <dd className="text-end tabular-nums">{money(p.paid)}</dd>
                <dt>{t('re.after.forfeited')}</dt>
                <dd className="text-end tabular-nums">{money(p.forfeiture)}</dd>
                <dt>{t('re.after.adminFee')}</dt>
                <dd className="text-end tabular-nums">{money(p.adminFee)}</dd>
                <dt className="font-semibold">{t('re.after.refundable')}</dt>
                <dd className="text-end font-semibold tabular-nums">{money(p.refundable)}</dd>
              </dl>
              {rows.length ? (
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-medium">{t('re.after.refundPlan')}</legend>
                  {rows.map((r, i) => (
                    <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                      <Input
                        type="date"
                        aria-label={t('re.after.refundDate', { n: i + 1 })}
                        value={r.dueDate}
                        onChange={(e) =>
                          setPlan(
                            rows.map((x, j) => (j === i ? { ...x, dueDate: e.target.value } : x)),
                          )
                        }
                      />
                      <Input
                        inputMode="decimal"
                        aria-label={t('re.after.refundAmount', { n: i + 1 })}
                        value={r.amount}
                        onChange={(e) =>
                          setPlan(
                            rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)),
                          )
                        }
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={rows.length === 1}
                        onClick={() => setPlan(rows.filter((_, j) => j !== i))}
                      >
                        {t('re.wizard.remove')}
                        <span className="sr-only"> {t('re.after.refundN', { n: i + 1 })}</span>
                      </Button>
                    </div>
                  ))}
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPlan([...rows, { dueDate: inThirty, amount: '0' }])}
                    >
                      {t('re.after.addRefund')}
                    </Button>
                    <span
                      role="status"
                      className={`ms-auto text-sm ${errors.plan ? 'text-danger' : 'text-muted-foreground'}`}
                    >
                      {errors.plan ?? t('re.after.planOk')}
                    </span>
                  </div>
                </fieldset>
              ) : null}
              <FormField label={t('re.after.unitAfter')}>
                {(f) => (
                  <NativeSelect
                    {...f}
                    value={unitAfter}
                    onChange={(e) => setUnitAfter(e.target.value as typeof unitAfter)}
                  >
                    <option value="available">{t('re.after.unitAvailable')}</option>
                    <option value="blocked">{t('re.after.unitBlocked')}</option>
                  </NativeSelect>
                )}
              </FormField>
              <FormField label={t('re.booking.reason')} error={tried ? errors.reason : null}>
                {(f) => (
                  <Textarea
                    {...f}
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </FormField>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('re.after.keep')}
            </Button>
            <Button type="submit" variant="destructive" disabled={busy || !p || blocked}>
              {t('re.after.requestCancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- registration & handover

const PROGRESS_TONE = { not_started: 'neutral', in_progress: 'warning', done: 'success' } as const;
const PROGRESS_KEYS: Record<string, MessageKey> = {
  not_started: 're.progress.notStarted',
  in_progress: 're.progress.inProgress',
  done: 're.progress.done',
};
const HANDOVER_ITEM_KEYS: Record<string, MessageKey> = {
  keys: 're.handover.item.keys',
  electricity: 're.handover.item.electricity',
  gas: 're.handover.item.gas',
  water: 're.handover.item.water',
  fittings: 're.handover.item.fittings',
  documents: 're.handover.item.documents',
};

export function RegistrationCard({ s, onChanged }: { s: SaleDetail; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const canCreate = useCan('re.registration.create');
  const canUpdate = useCan('re.registration.update');
  const start = useStartRegistration(s.id);
  const reg = s.after.registration;
  return (
    <section aria-labelledby="reg-h" className="flex flex-col gap-2 rounded-card border p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="reg-h" className="font-semibold">
          {t('re.sale.registration')}
        </h3>
        <StatusBadge tone={PROGRESS_TONE[s.registrationStatus]}>
          {t(PROGRESS_KEYS[s.registrationStatus]!)}
        </StatusBadge>
      </div>
      {!reg ? (
        canCreate && s.status === 'active' ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={start.isPending}
              onClick={() =>
                start.mutate(undefined, {
                  onSuccess: onChanged,
                  onError: (e) => toast.error(errorText(e, t('errors.network'))),
                })
              }
            >
              {t('re.after.startRegistration')}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('re.after.notStarted')}</p>
        )
      ) : reg.status === 'done' ? (
        <p className="text-sm">
          {t('re.after.deedLine', {
            no: reg.deedNo ?? '',
            date: reg.deedDate ? formatDate(reg.deedDate, { locale }) : '',
            office: reg.subRegistryOffice ?? '',
          })}
        </p>
      ) : (
        <RegistrationForm reg={reg} canUpdate={canUpdate} onChanged={onChanged} />
      )}
    </section>
  );
}

function RegistrationForm({
  reg,
  canUpdate,
  onChanged,
}: {
  reg: Registration;
  canUpdate: boolean;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const update = useUpdateRegistration(reg.id);
  const complete = useCompleteRegistration(reg.id);
  const [v, setV] = useState({
    deedNo: reg.deedNo ?? '',
    deedDate: reg.deedDate ?? '',
    subRegistryOffice: reg.subRegistryOffice ?? '',
    registrationCost: reg.registrationCost,
    costPaidBy: reg.costPaidBy,
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((x) => ({ ...x, [k]: e.target.value }));
  const save = (then?: (version: number) => void) =>
    update.mutate(
      {
        version: reg.version,
        deedNo: v.deedNo || null,
        deedDate: v.deedDate || null,
        subRegistryOffice: v.subRegistryOffice || null,
        ...(AMOUNT.test(v.registrationCost) ? { registrationCost: v.registrationCost } : {}),
        costPaidBy: v.costPaidBy,
      },
      {
        onSuccess: (out) =>
          then ? then(out.version) : (toast.success(t('re.after.saved')), onChanged()),
        onError: (e) => toast.error(errorText(e, t('errors.network'))),
      },
    );
  return (
    <form
      noValidate
      onSubmit={(e) => (e.preventDefault(), save())}
      className="grid gap-2 sm:grid-cols-2"
    >
      <FormField label={t('re.after.deedNo')}>
        {(p) => <Input {...p} value={v.deedNo} readOnly={!canUpdate} onChange={set('deedNo')} />}
      </FormField>
      <FormField label={t('re.after.deedDate')}>
        {(p) => (
          <Input
            {...p}
            type="date"
            value={v.deedDate}
            readOnly={!canUpdate}
            onChange={set('deedDate')}
          />
        )}
      </FormField>
      <FormField label={t('re.after.subRegistry')}>
        {(p) => (
          <Input
            {...p}
            value={v.subRegistryOffice}
            readOnly={!canUpdate}
            onChange={set('subRegistryOffice')}
          />
        )}
      </FormField>
      <FormField label={t('re.after.registrationCost')}>
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={v.registrationCost}
            readOnly={!canUpdate}
            onChange={set('registrationCost')}
          />
        )}
      </FormField>
      <FormField label={t('re.after.costPaidBy')}>
        {(p) => (
          <NativeSelect
            {...p}
            value={v.costPaidBy}
            disabled={!canUpdate}
            onChange={set('costPaidBy')}
          >
            <option value="customer">{t('re.after.paidByCustomer')}</option>
            <option value="company">{t('re.after.paidByCompany')}</option>
          </NativeSelect>
        )}
      </FormField>
      {canUpdate ? (
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
          <Button type="submit" variant="outline" size="sm" disabled={update.isPending}>
            {t('re.after.save')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={update.isPending || complete.isPending || !v.deedNo || !v.deedDate}
            onClick={() =>
              save((version) =>
                complete.mutate(version, {
                  onSuccess: () => {
                    toast.success(t('re.after.registered'));
                    onChanged();
                  },
                  onError: (e) => toast.error(errorText(e, t('errors.network'))),
                }),
              )
            }
          >
            {t('re.after.completeRegistration')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

export function HandoverCard({ s, onChanged }: { s: SaleDetail; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const canCreate = useCan('re.handover.create');
  const start = useStartHandover(s.id);
  const h = s.after.handover;
  return (
    <section aria-labelledby="ho-h" className="flex flex-col gap-2 rounded-card border p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="ho-h" className="font-semibold">
          {t('re.sale.handover')}
        </h3>
        <div className="flex items-center gap-2">
          {h ? <PrintMenu entityKey="real_estate.handover" id={h.id} /> : null}
          <StatusBadge tone={PROGRESS_TONE[s.handoverStatus]}>
            {t(PROGRESS_KEYS[s.handoverStatus]!)}
          </StatusBadge>
        </div>
      </div>
      {!h ? (
        canCreate && s.status === 'active' ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={start.isPending}
              onClick={() =>
                start.mutate(undefined, {
                  onSuccess: onChanged,
                  onError: (e) => toast.error(errorText(e, t('errors.network'))),
                })
              }
            >
              {t('re.after.startHandover')}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('re.after.notStarted')}</p>
        )
      ) : h.status === 'done' ? (
        <p className="text-sm">
          {t('re.after.handedOver', {
            date: h.handoverDate ? formatDate(h.handoverDate, { locale }) : '',
          })}
        </p>
      ) : h.status === 'pending_approval' ? (
        <InlineAlert tone="warning">{t('re.after.handoverPending')}</InlineAlert>
      ) : (
        <HandoverForm h={h} onChanged={onChanged} />
      )}
    </section>
  );
}

function HandoverForm({ h, onChanged }: { h: Handover; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const canUpdate = useCan('re.handover.update');
  const canComplete = useCan('wf.handover.complete');
  const update = useUpdateHandover(h.id);
  const transition = useRecordTransition('real_estate.handover');
  const [items, setItems] = useState(h.checklist);
  const [date, setDate] = useState(h.handoverDate ?? todayIn('Asia/Dhaka'));
  const [reason, setReason] = useState(h.exceptionReason ?? '');
  const owed = new Decimal(h.outstanding).gt(0);
  const save = (then?: () => void) =>
    update.mutate(
      {
        version: h.version,
        handoverDate: date || null,
        checklist: items,
        exceptionReason: reason || null,
      },
      {
        onSuccess: (out) => {
          if (then && out.ready) then();
          else if (then) toast.error(t('re.after.handoverNotReady'));
          else toast.success(t('re.after.saved'));
          onChanged();
        },
        onError: (e) => toast.error(errorText(e, t('errors.network'))),
      },
    );
  return (
    <form
      noValidate
      onSubmit={(e) => (e.preventDefault(), save())}
      className="flex flex-col gap-2 text-sm"
    >
      <fieldset className="grid gap-1 sm:grid-cols-2">
        <legend className="mb-1 font-medium">{t('re.after.checklist')}</legend>
        {items.map((c, i) => (
          <label key={c.key} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={c.done}
              disabled={!canUpdate}
              onChange={(e) =>
                setItems(items.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))
              }
            />
            {HANDOVER_ITEM_KEYS[c.key] ? t(HANDOVER_ITEM_KEYS[c.key]!) : c.key}
          </label>
        ))}
      </fieldset>
      <FormField label={t('re.after.handoverDate')}>
        {(p) => (
          <Input
            {...p}
            type="date"
            value={date}
            readOnly={!canUpdate}
            onChange={(e) => setDate(e.target.value)}
          />
        )}
      </FormField>
      {owed ? (
        <>
          <InlineAlert tone="warning">
            {t('re.after.stillOwed')} <MoneyText amount={h.outstanding} locale={locale} />
          </InlineAlert>
          <FormField label={t('re.after.exceptionReason')}>
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                value={reason}
                readOnly={!canUpdate}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
        </>
      ) : null}
      {canUpdate ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" size="sm" disabled={update.isPending}>
            {t('re.after.save')}
          </Button>
          {canComplete ? (
            <Button
              type="button"
              size="sm"
              disabled={update.isPending || transition.isPending}
              onClick={() =>
                save(() =>
                  transition.mutate(
                    { id: h.id, transition: 'complete' },
                    {
                      onSuccess: (out) => {
                        toast.success(
                          out.outcome === 'pending'
                            ? t('re.after.sentForApproval')
                            : t('re.after.handedOverNow'),
                        );
                        onChanged();
                      },
                      onError: (e) => toast.error(errorText(e, t('errors.network'))),
                    },
                  ),
                )
              }
            >
              {t('re.after.handOver')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

export function TransfersTab({ s }: { s: SaleDetail }) {
  const { t, locale } = useI18n();
  if (!s.after.transfers.length) return null;
  return (
    <ol className="flex flex-col gap-2 text-sm">
      {s.after.transfers.map((tr) => (
        <li key={tr.id} className="rounded-control border px-3 py-2">
          <span className="font-medium">
            {tr.fromNames.join(', ')} → {tr.toNames.join(', ')}
          </span>{' '}
          <StatusBadge
            tone={
              tr.status === 'approved'
                ? 'success'
                : tr.status === 'pending_approval'
                  ? 'warning'
                  : 'neutral'
            }
          >
            {t(
              tr.status === 'approved'
                ? 're.after.statusApproved'
                : tr.status === 'pending_approval'
                  ? 're.bookingStatus.pendingApproval'
                  : tr.status === 'withdrawn'
                    ? 're.after.statusWithdrawn'
                    : 're.bookingStatus.draft',
            )}
          </StatusBadge>
          <span className="block text-xs text-muted-foreground">
            {formatDate(tr.executedOn ?? tr.transferDate, { locale })} · {t('re.after.transferFee')}{' '}
            <MoneyText amount={tr.fee} locale={locale} /> · {tr.reason}
          </span>
        </li>
      ))}
    </ol>
  );
}
