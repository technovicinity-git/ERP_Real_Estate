'use client';
// Actions of automations and workflow effects (docs/03 §8–9, P3-10): set a field, create a
// record, send an e-mail/SMS from a message template, notify users, call a webhook (secret by
// reference only) or run a registered hook. Values are a literal, a field of the record, or —
// for holders of `studio.advanced.view` — any JSONLogic expression.
import type { Action, EffectiveMetadata } from '@nexus/core-metadata';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import { Button, Input, NativeSelect, Textarea } from '@nexus/ui';
import { useId, useState } from 'react';

import { I18nInputs } from './kit';
import { asText } from './ops';

const TYPES = [
  'set_field',
  'create_record',
  'send_email',
  'send_sms',
  'notify',
  'webhook',
  'run_hook',
] as const;
type ActionType = (typeof TYPES)[number];
const TYPE_KEYS = {
  set_field: 'setField',
  create_record: 'createRecord',
  send_email: 'sendEmail',
  send_sms: 'sendSms',
  notify: 'notify',
  webhook: 'webhook',
  run_hook: 'runHook',
} as const;
const typeKey = (x: ActionType) => TYPE_KEYS[x];

export function defaultAction(
  type: ActionType,
  entityFields: string[],
  templates: string[],
  hooks: string[],
): Action {
  switch (type) {
    case 'set_field':
      return { type, field: entityFields[0] ?? 'status', value: '' };
    case 'create_record':
      return { type, entity: 'x.item', values: {} };
    case 'send_email':
    case 'send_sms':
      return {
        type,
        template: templates[0] ?? 'core.template',
        to: { var: entityFields[0] ?? 'id' },
      };
    case 'notify':
      return { type, users: { var: 'created_by' }, message: { en: '' } };
    case 'webhook':
      return { type, url: 'https://', secretRef: 'webhook.default', payload: { var: 'id' } };
    case 'run_hook':
      return { type, hook: hooks[0] ?? 'module.hook' };
  }
}

/** A literal, a field (`{ var }`) or JSON (advanced). */
export function ValueInput({
  label,
  value,
  onChange,
  fields,
  advanced,
  disabled,
}: {
  label: string;
  value: unknown;
  onChange: (v: unknown) => void;
  fields: { value: string; label: string }[];
  advanced: boolean;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const isVar =
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    'var' in value;
  const isLiteral =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  const mode: 'literal' | 'field' | 'json' = isVar
    ? 'field'
    : isLiteral || value === undefined
      ? 'literal'
      : 'json';
  const [json, setJson] = useState(() => (mode === 'json' ? JSON.stringify(value) : ''));
  return (
    <div className="flex flex-col gap-1">
      <span id={`${id}-l`} className="text-xs text-muted-foreground">
        {label}
      </span>
      <div className="flex gap-1.5" role="group" aria-labelledby={`${id}-l`}>
        <NativeSelect
          aria-label={t('cp.studio.act.valueKind', { what: label })}
          className="w-28"
          disabled={disabled}
          value={mode}
          onChange={(e) => {
            const m = e.target.value;
            if (m === 'field') onChange({ var: fields[0]?.value ?? 'id' });
            else if (m === 'literal') onChange('');
            else setJson(JSON.stringify(value ?? {}));
          }}
        >
          <option value="literal">{t('cp.studio.act.literal')}</option>
          <option value="field">{t('cp.studio.act.field')}</option>
          {advanced || mode === 'json' ? <option value="json">JSON</option> : null}
        </NativeSelect>
        {mode === 'field' ? (
          <NativeSelect
            aria-label={label}
            disabled={disabled}
            value={(value as { var: string }).var}
            onChange={(e) => onChange({ var: e.target.value })}
          >
            {fields.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </NativeSelect>
        ) : mode === 'literal' ? (
          <Input
            aria-label={label}
            disabled={disabled}
            value={asText(value)}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <Textarea
            aria-label={label}
            className="font-mono text-xs"
            rows={2}
            disabled={disabled || !advanced}
            value={json}
            onChange={(e) => {
              setJson(e.target.value);
              try {
                onChange(JSON.parse(e.target.value));
              } catch {
                /* keep the last valid value */
              }
            }}
          />
        )}
      </div>
    </div>
  );
}

export function ActionsEditor({
  label,
  actions,
  onChange,
  entity,
  live,
  hooks,
  advanced,
  disabled,
  allowRecordActions = true,
}: {
  label: string;
  actions: Action[];
  onChange: (a: Action[]) => void;
  entity: string | null;
  live: EffectiveMetadata;
  hooks: {
    key: string;
    label: { en: string; bn?: string | undefined };
    entity?: string | undefined;
  }[];
  advanced: boolean;
  disabled: boolean;
  /** set_field needs a record (not for event triggers). */
  allowRecordActions?: boolean;
}) {
  const { t, locale } = useI18n();
  const e = entity ? live.entities.find((x) => x.key === entity) : undefined;
  const fields = (e?.fields ?? [])
    .filter((f) => f.type !== 'table')
    .map((f) => ({ value: f.key, label: resolveText(f.label, locale) }));
  const templates = live.notificationTemplates.map((n) => n.key);
  const usableHooks = hooks.filter((h) => !h.entity || h.entity === entity);
  const set = (i: number, a: Action) => onChange(actions.map((x, j) => (j === i ? a : x)));
  const [adding, setAdding] = useState<ActionType>('send_sms');
  return (
    <fieldset className="flex flex-col gap-2 rounded-md border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium">{label}</legend>
      {actions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('cp.studio.act.none')}</p>
      ) : null}
      <ol className="flex flex-col gap-3">
        {actions.map((a, i) => (
          <li key={i} className="flex flex-col gap-2 rounded-md border p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {i + 1}. {t(`cp.studio.act.types.${typeKey(a.type)}`)}
              </span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t('cp.studio.act.remove', { n: i + 1 })}
                onClick={() => onChange(actions.filter((_, j) => j !== i))}
              >
                <TrashIcon aria-hidden className="size-4" />
              </Button>
            </div>
            {a.type === 'set_field' ? (
              <div className="grid gap-2 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t('cp.studio.act.fieldToSet')}
                  <NativeSelect
                    value={a.field}
                    onChange={(ev) => set(i, { ...a, field: ev.target.value })}
                  >
                    {fields.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <ValueInput
                  label={t('cp.studio.act.value')}
                  value={a.value}
                  onChange={(v) => set(i, { ...a, value: v as never })}
                  fields={fields}
                  advanced={advanced}
                  disabled={disabled}
                />
              </div>
            ) : null}
            {a.type === 'send_email' || a.type === 'send_sms' ? (
              <div className="grid gap-2 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t('cp.studio.act.template')}
                  <NativeSelect
                    value={a.template}
                    onChange={(ev) => set(i, { ...a, template: ev.target.value })}
                  >
                    {!templates.includes(a.template) ? (
                      <option value={a.template}>{a.template}</option>
                    ) : null}
                    {live.notificationTemplates.map((n) => (
                      <option key={n.key} value={n.key}>
                        {resolveText(n.label, locale)}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <ValueInput
                  label={t('cp.studio.act.to')}
                  value={a.to}
                  onChange={(v) => set(i, { ...a, to: v as never })}
                  fields={fields}
                  advanced={advanced}
                  disabled={disabled}
                />
              </div>
            ) : null}
            {a.type === 'notify' ? (
              <div className="grid gap-2 md:grid-cols-2">
                <ValueInput
                  label={t('cp.studio.act.users')}
                  value={a.users}
                  onChange={(v) => set(i, { ...a, users: v as never })}
                  fields={fields}
                  advanced={advanced}
                  disabled={disabled}
                />
                <I18nInputs
                  label={t('cp.studio.act.message')}
                  value={a.message}
                  onChange={(m) => set(i, { ...a, message: m })}
                  disabled={disabled}
                />
              </div>
            ) : null}
            {a.type === 'webhook' ? (
              <div className="grid gap-2 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t('cp.studio.act.url')}
                  <Input value={a.url} onChange={(ev) => set(i, { ...a, url: ev.target.value })} />
                </label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {t('cp.studio.act.secretRef')}
                  <Input
                    className="font-mono"
                    value={a.secretRef}
                    onChange={(ev) => set(i, { ...a, secretRef: ev.target.value })}
                  />
                </label>
                <ValueInput
                  label={t('cp.studio.act.payload')}
                  value={a.payload}
                  onChange={(v) => set(i, { ...a, payload: v as never })}
                  fields={fields}
                  advanced={advanced}
                  disabled={disabled}
                />
              </div>
            ) : null}
            {a.type === 'run_hook' ? (
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('cp.studio.act.hook')}
                <NativeSelect
                  value={a.hook}
                  onChange={(ev) => set(i, { ...a, hook: ev.target.value })}
                >
                  {!usableHooks.some((h) => h.key === a.hook) ? (
                    <option value={a.hook}>{a.hook}</option>
                  ) : null}
                  {usableHooks.map((h) => (
                    <option key={h.key} value={h.key}>
                      {resolveText(h.label, locale)}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            ) : null}
            {a.type === 'create_record' ? (
              <CreateRecordEditor
                action={a}
                onChange={(x) => set(i, x)}
                live={live}
                fields={fields}
                advanced={advanced}
                disabled={disabled}
              />
            ) : null}
          </li>
        ))}
      </ol>
      <div className="flex gap-2">
        <NativeSelect
          aria-label={t('cp.studio.act.kind')}
          className="w-48"
          value={adding}
          onChange={(ev) => setAdding(ev.target.value as ActionType)}
        >
          {TYPES.filter((x) => allowRecordActions || x !== 'set_field').map((x) => (
            <option key={x} value={x}>
              {t(`cp.studio.act.types.${typeKey(x)}`)}
            </option>
          ))}
        </NativeSelect>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={actions.length >= 20}
          onClick={() =>
            onChange([
              ...actions,
              defaultAction(
                adding,
                fields.map((f) => f.value),
                templates,
                usableHooks.map((h) => h.key),
              ),
            ])
          }
        >
          <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.act.add')}
        </Button>
      </div>
    </fieldset>
  );
}

function CreateRecordEditor({
  action,
  onChange,
  live,
  fields,
  advanced,
  disabled,
}: {
  action: Extract<Action, { type: 'create_record' }>;
  onChange: (a: Action) => void;
  live: EffectiveMetadata;
  fields: { value: string; label: string }[];
  advanced: boolean;
  disabled: boolean;
}) {
  const { t, locale } = useI18n();
  const target = live.entities.find((e) => e.key === action.entity);
  const targetFields = (target?.fields ?? []).filter((f) => f.type !== 'table');
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t('cp.studio.kit.entity')}
        <NativeSelect
          value={action.entity}
          onChange={(e) => onChange({ ...action, entity: e.target.value, values: {} })}
        >
          {!target ? <option value={action.entity}>{action.entity}</option> : null}
          {live.entities.map((e) => (
            <option key={e.key} value={e.key}>
              {resolveText(e.label, locale)}
            </option>
          ))}
        </NativeSelect>
      </label>
      {targetFields.map((f) => (
        <ValueInput
          key={f.key}
          label={resolveText(f.label, locale)}
          value={action.values[f.key]}
          fields={fields}
          advanced={advanced}
          disabled={disabled}
          onChange={(v) => {
            const values = { ...action.values } as Record<string, unknown>;
            if (v === '' || v === undefined) delete values[f.key];
            else values[f.key] = v;
            onChange({ ...action, values } as Action);
          }}
        />
      ))}
    </div>
  );
}
