'use client';
// Restrictions of one grant (09 §2.3, P1-04c): a time window (hours, weekdays, back-dating)
// and conditions on the record ("status is draft"). Edits the role's working copy — the
// matrix save bar saves them with the rest. Conditions are stored now but only take effect
// once the rules engine evaluates them (P2-02); until then a conditional grant fails closed,
// which the dialog says.
import {
  type CatalogFieldEntity,
  type CatalogPermission,
  CONDITION_COMPARE_OPS,
  type ConditionCompareOp,
  type TimeWindowInput,
} from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineAlert,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nexus/ui';
import { useId } from 'react';
import { Controller, useFieldArray } from 'react-hook-form';
import { z } from 'zod';

import { Field, fieldError, SelectField, useZodForm } from '../../../lib/form';
import { useLabel } from '../common';
import { conditionToRows, rowsProblem, rowsToCondition } from '../condition-model';
import type { GrantState } from '../matrix-model';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIELD = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
/** Sunday first, as stored (0 = Sunday … 6 = Saturday). */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const WEEKDAY_KEYS: Record<number, MessageKey> = {
  0: 'admin.restrict.day.sun',
  1: 'admin.restrict.day.mon',
  2: 'admin.restrict.day.tue',
  3: 'admin.restrict.day.wed',
  4: 'admin.restrict.day.thu',
  5: 'admin.restrict.day.fri',
  6: 'admin.restrict.day.sat',
};
const OP_KEYS: Record<ConditionCompareOp, MessageKey> = {
  '==': 'admin.restrict.op.eq',
  '!=': 'admin.restrict.op.ne',
  '<': 'admin.restrict.op.lt',
  '<=': 'admin.restrict.op.le',
  '>': 'admin.restrict.op.gt',
  '>=': 'admin.restrict.op.ge',
  in: 'admin.restrict.op.in',
};

const RestrictionsSchema = z
  .object({
    useHours: z.boolean(),
    from: z.string(),
    to: z.string(),
    /** Empty = every day. */
    weekdays: z.array(z.number().int().min(0).max(6)),
    backdate: z.string().regex(/^\d{0,4}$/, 'admin.restrict.backdateInvalid'),
    match: z.enum(['all', 'any']),
    rules: z
      .array(
        z.object({
          field: z.string().trim().regex(FIELD, 'admin.restrict.fieldInvalid'),
          op: z.enum(CONDITION_COMPARE_OPS),
          value: z.string().max(200, 'form.invalid'),
        }),
      )
      .max(20),
    /** The saved condition can't be shown as rows: keep it unless removed. */
    keepComplex: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.useHours) {
      if (!HHMM.test(v.from))
        ctx.addIssue({ code: 'custom', path: ['from'], message: 'admin.restrict.timeInvalid' });
      if (!HHMM.test(v.to))
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'admin.restrict.timeInvalid' });
      if (v.from === v.to)
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'admin.restrict.sameTime' });
    }
    if (rowsProblem({ match: v.match, rules: v.rules })) {
      ctx.addIssue({ code: 'custom', path: ['rules'], message: 'admin.restrict.conditionInvalid' });
    }
  });

type Values = z.input<typeof RestrictionsSchema>;

function initial(grant: GrantState): Values {
  const w = grant.timeWindow ?? null;
  const rows = conditionToRows(grant.conditions ?? null);
  return {
    useHours: !!w?.hours,
    from: w?.hours?.from ?? '09:00',
    to: w?.hours?.to ?? '18:00',
    weekdays: w?.weekdays ?? [],
    backdate: w?.maxBackdateDays !== undefined ? String(w.maxBackdateDays) : '',
    match: rows?.match ?? 'all',
    rules: rows?.rules ?? [],
    keepComplex: rows === null,
  };
}

/** Form values → what the grant stores (nothing set → null). */
export function toRestrictions(
  v: z.output<typeof RestrictionsSchema>,
  saved: GrantState,
): { timeWindow: TimeWindowInput | null; conditions: unknown } {
  const window: TimeWindowInput = {
    ...(v.useHours ? { hours: { from: v.from, to: v.to } } : {}),
    ...(v.weekdays.length && v.weekdays.length < 7
      ? { weekdays: [...v.weekdays].sort((a, b) => a - b) }
      : {}),
    ...(v.backdate !== '' ? { maxBackdateDays: Number(v.backdate) } : {}),
  };
  const conditions = v.keepComplex
    ? (saved.conditions ?? null)
    : rowsToCondition({ match: v.match, rules: v.rules });
  return { timeWindow: Object.keys(window).length ? window : null, conditions };
}

export interface RestrictionsDialogProps {
  permission: CatalogPermission;
  grant: GrantState;
  /** Fields of the entity, when its manifest declares them (others: free text). */
  fields: CatalogFieldEntity | undefined;
  readOnly: boolean;
  onApply: (r: { timeWindow: TimeWindowInput | null; conditions: unknown }) => void;
  onClose: () => void;
}

export function RestrictionsDialog(props: RestrictionsDialogProps) {
  const { t } = useI18n();
  const label = useLabel();
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent
        closeLabel={t('shell.nav.close')}
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {t('admin.restrict.title', { permission: label(props.permission.label) })}
          </DialogTitle>
          <DialogDescription>{t('admin.restrict.description')}</DialogDescription>
        </DialogHeader>
        <RestrictionsForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

function RestrictionsForm({ grant, fields, readOnly, onApply, onClose }: RestrictionsDialogProps) {
  const { t } = useI18n();
  const label = useLabel();
  const form = useZodForm(RestrictionsSchema, { defaultValues: initial(grant) });
  const rules = useFieldArray({ control: form.control, name: 'rules' });
  const useHours = form.watch('useHours');
  const keepComplex = form.watch('keepComplex');
  const daysId = useId();
  const fieldListId = useId();
  const rulesError = fieldError(form, 'rules');

  const submit = form.handleSubmit((v) => {
    onApply(toRestrictions(v, grant));
    onClose();
  });

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
      <fieldset disabled={readOnly} className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">{t('admin.restrict.window')}</legend>
        <Controller
          control={form.control}
          name="useHours"
          render={({ field }) => (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                ref={field.ref}
                checked={field.value}
                onCheckedChange={(on) => field.onChange(on === true)}
              />
              {t('admin.restrict.onlyHours')}
            </label>
          )}
        />
        {useHours ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field form={form} name="from" label={t('admin.restrict.from')}>
              {(f) => <Input {...f} type="time" />}
            </Field>
            <Field
              form={form}
              name="to"
              label={t('admin.restrict.to')}
              hint={t('admin.restrict.wrapHint')}
            >
              {(f) => <Input {...f} type="time" />}
            </Field>
          </div>
        ) : null}
        <Controller
          control={form.control}
          name="weekdays"
          render={({ field }) => (
            <div role="group" aria-labelledby={daysId} className="flex flex-col gap-1.5">
              <span id={daysId} className="text-sm font-medium">
                {t('admin.restrict.days')}
              </span>
              <div className="flex flex-wrap gap-3">
                {WEEKDAYS.map((d) => (
                  <label key={d} className="flex items-center gap-1.5 text-sm">
                    <Checkbox
                      checked={field.value.includes(d)}
                      onCheckedChange={(on) =>
                        field.onChange(
                          on ? [...field.value, d] : field.value.filter((x) => x !== d),
                        )
                      }
                    />
                    {t(WEEKDAY_KEYS[d]!)}
                  </label>
                ))}
              </div>
              <span className="text-xs text-muted-foreground">{t('admin.restrict.daysHint')}</span>
            </div>
          )}
        />
        <Field
          form={form}
          name="backdate"
          label={t('admin.restrict.backdate')}
          hint={t('admin.restrict.backdateHint')}
          className="max-w-xs"
        >
          {(f) => <Input {...f} inputMode="numeric" />}
        </Field>
      </fieldset>

      <fieldset disabled={readOnly} className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">{t('admin.restrict.conditions')}</legend>
        <InlineAlert tone="info">{t('admin.restrict.notActive')}</InlineAlert>
        {keepComplex ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">{t('admin.restrict.complex')}</p>
            <pre className="max-h-40 overflow-auto rounded-control bg-surface-muted p-2 text-xs whitespace-pre-wrap">
              {JSON.stringify(grant.conditions, null, 2)}
            </pre>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => form.setValue('keepComplex', false, { shouldDirty: true })}
            >
              {t('admin.restrict.replaceComplex')}
            </Button>
          </div>
        ) : (
          <>
            {rules.fields.length > 1 ? (
              <SelectField
                form={form}
                name="match"
                label={t('admin.restrict.match')}
                className="max-w-xs"
                options={[
                  { value: 'all', label: t('admin.restrict.matchAll') },
                  { value: 'any', label: t('admin.restrict.matchAny') },
                ]}
              />
            ) : null}
            {fields?.fields.length ? (
              <datalist id={fieldListId}>
                {fields.fields.map((f) => (
                  <option key={f.name} value={f.name}>
                    {label(f.label)}
                  </option>
                ))}
              </datalist>
            ) : null}
            <ol className="flex flex-col gap-3">
              {rules.fields.map((r, i) => (
                <li key={r.id} className="grid items-end gap-2 sm:grid-cols-[1fr_10rem_1fr_auto]">
                  <Field form={form} name={`rules.${i}.field`} label={t('admin.restrict.field')}>
                    {(f) => (
                      <Input
                        {...f}
                        list={fieldListId}
                        autoCapitalize="none"
                        spellCheck={false}
                        className="font-mono"
                      />
                    )}
                  </Field>
                  <Controller
                    control={form.control}
                    name={`rules.${i}.op`}
                    render={({ field }) => (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium" id={`${fieldListId}-op-${i}`}>
                          {t('admin.restrict.operator')}
                        </span>
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger ref={field.ref} aria-labelledby={`${fieldListId}-op-${i}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CONDITION_COMPARE_OPS.map((op) => (
                              <SelectItem key={op} value={op}>
                                {t(OP_KEYS[op])}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  />
                  <Field
                    form={form}
                    name={`rules.${i}.value`}
                    label={t('admin.restrict.value')}
                    {...(form.watch(`rules.${i}.op`) === 'in'
                      ? { hint: t('admin.restrict.inHint') }
                      : {})}
                  >
                    {(f) => <Input {...f} />}
                  </Field>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => rules.remove(i)}
                    aria-label={t('admin.restrict.removeRule', { n: i + 1 })}
                  >
                    {t('admin.restrict.remove')}
                  </Button>
                </li>
              ))}
            </ol>
            {rulesError ? (
              <p role="alert" className="text-xs font-medium text-danger">
                {rulesError}
              </p>
            ) : null}
            {rules.fields.length < 20 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => rules.append({ field: '', op: '==', value: '' })}
              >
                {t('admin.restrict.addRule')}
              </Button>
            ) : null}
          </>
        )}
      </fieldset>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('security.cancel')}
        </Button>
        {readOnly ? null : <Button type="submit">{t('admin.restrict.apply')}</Button>}
      </DialogFooter>
    </form>
  );
}
