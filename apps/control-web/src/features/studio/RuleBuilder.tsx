'use client';
// Visual rule builder (wireframe studio-form-designer.md §5, P3-09): "All / Any of" conditions on
// the entity's fields, one level of nested groups, stored as plain JSONLogic (@nexus/core-metadata
// `exprFromRule` / `ruleFromExpr`). Expressions the builder can't show are never rewritten: they
// stay as they are, and only holders of `studio.advanced.view` see/edit the JSON.
import {
  exprFromRule,
  resolveText,
  RULE_OPERATORS,
  type RuleCondition,
  ruleFromExpr,
  type RuleGroup,
  type RuleOperator,
} from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import { Button, InlineAlert, Input, NativeSelect, Textarea } from '@nexus/ui';
import { useId, useState } from 'react';

import type { I18n } from './ops';

export interface RuleField {
  key: string;
  type: string;
  label: I18n;
  options?: { value: string; label: I18n }[] | undefined;
}

const NUMERIC = new Set(['int', 'decimal', 'money', 'percent']);

function opsFor(type: string): RuleOperator[] {
  if (NUMERIC.has(type) || type === 'date' || type === 'datetime')
    return ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty'];
  if (type === 'select') return ['eq', 'ne', 'in', 'empty', 'not_empty'];
  if (type === 'boolean') return ['eq', 'ne'];
  return ['eq', 'ne', 'empty', 'not_empty'];
}

/** Literal of the right kind: numbers for int, strings for money/decimal (exact). */
function coerce(field: RuleField | undefined, raw: string): string | number | boolean {
  if (field?.type === 'boolean') return raw === 'true';
  if (field?.type === 'int') return raw === '' || Number.isNaN(Number(raw)) ? raw : Number(raw);
  return raw;
}

export function RuleBuilder({
  label,
  fields,
  value,
  onChange,
  advanced,
  disabled,
}: {
  label: string;
  fields: readonly RuleField[];
  value: unknown;
  onChange: (expr: Record<string, unknown> | undefined) => void;
  /** `studio.advanced.view`: may see and edit the JSON. */
  advanced: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [json, setJson] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState(false);
  const empty: RuleGroup = { kind: 'group', match: 'all', items: [] };
  const parsed = value === undefined || value === null ? empty : ruleFromExpr(value);

  const emit = (g: RuleGroup) => onChange(exprFromRule(g) ?? undefined);

  if (parsed === null && json === null) {
    return (
      <fieldset className="flex flex-col gap-2 rounded-md border p-3" disabled={disabled}>
        <legend className="px-1 text-sm font-medium">{label}</legend>
        <InlineAlert tone="info">{t('cp.rule.advancedOnly')}</InlineAlert>
        {advanced ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setJson(JSON.stringify(value, null, 2))}
          >
            {t('cp.studio.kit.viewJson')}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>
          {t('cp.rule.clear')}
        </Button>
      </fieldset>
    );
  }

  const group = parsed ?? empty;
  const newCondition = (): RuleCondition => {
    const f = fields[0];
    return {
      kind: 'condition',
      field: f?.key ?? '',
      op: 'eq',
      value: f?.type === 'boolean' ? true : '',
    };
  };

  return (
    <fieldset className="flex flex-col gap-2 rounded-md border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium">{label}</legend>
      {json !== null && advanced ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-json`} className="text-xs text-muted-foreground">
            {t('cp.rule.json')}
          </label>
          <Textarea
            id={`${id}-json`}
            className="font-mono text-xs"
            rows={6}
            value={json}
            aria-invalid={jsonError || undefined}
            onChange={(e) => {
              setJson(e.target.value);
              try {
                const v = e.target.value.trim()
                  ? (JSON.parse(e.target.value) as Record<string, unknown>)
                  : undefined;
                setJsonError(false);
                onChange(v);
              } catch {
                setJsonError(true);
              }
            }}
          />
          {jsonError ? <p className="text-xs text-danger">{t('cp.rule.badJson')}</p> : null}
          <div>
            <Button type="button" size="sm" variant="ghost" onClick={() => setJson(null)}>
              {t('cp.studio.kit.hideJson')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <GroupEditor
            group={group}
            fields={fields}
            depth={0}
            onChange={emit}
            newCondition={newCondition}
          />
          {advanced ? (
            <div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setJson(JSON.stringify(value ?? {}, null, 2))}
              >
                {t('cp.studio.kit.viewJson')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </fieldset>
  );
}

function GroupEditor({
  group,
  fields,
  depth,
  onChange,
  newCondition,
}: {
  group: RuleGroup;
  fields: readonly RuleField[];
  depth: number;
  onChange: (g: RuleGroup) => void;
  newCondition: () => RuleCondition;
}) {
  const { t } = useI18n();
  const id = useId();
  const setItem = (i: number, item: RuleGroup['items'][number] | null) =>
    onChange({
      ...group,
      items: item
        ? group.items.map((x, j) => (j === i ? item : x))
        : group.items.filter((_, j) => j !== i),
    });
  return (
    <div
      className={
        depth ? 'flex flex-col gap-2 rounded-md border border-dashed p-2' : 'flex flex-col gap-2'
      }
    >
      <div className="flex items-center gap-2 text-sm">
        <label htmlFor={`${id}-match`}>{t('cp.rule.match')}</label>
        <NativeSelect
          id={`${id}-match`}
          className="w-auto"
          value={group.match}
          onChange={(e) => onChange({ ...group, match: e.target.value as 'all' | 'any' })}
        >
          <option value="all">{t('cp.rule.all')}</option>
          <option value="any">{t('cp.rule.any')}</option>
        </NativeSelect>
        <span>{t('cp.rule.ofThese')}</span>
      </div>
      {group.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('cp.rule.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {group.items.map((item, i) => (
            <li key={i}>
              {item.kind === 'group' ? (
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1">
                    <GroupEditor
                      group={item}
                      fields={fields}
                      depth={depth + 1}
                      onChange={(g) => setItem(i, g)}
                      newCondition={newCondition}
                    />
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t('cp.rule.removeGroup')}
                    onClick={() => setItem(i, null)}
                  >
                    <TrashIcon aria-hidden className="size-4" />
                  </Button>
                </div>
              ) : (
                <ConditionEditor
                  condition={item}
                  fields={fields}
                  index={i}
                  onChange={(c) => setItem(i, c)}
                  onRemove={() => setItem(i, null)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!fields.length}
          onClick={() => onChange({ ...group, items: [...group.items, newCondition()] })}
        >
          <PlusIcon aria-hidden className="size-4" />
          {t('cp.rule.addCondition')}
        </Button>
        {depth === 0 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!fields.length}
            onClick={() =>
              onChange({
                ...group,
                items: [
                  ...group.items,
                  {
                    kind: 'group',
                    match: group.match === 'all' ? 'any' : 'all',
                    items: [newCondition()],
                  },
                ],
              })
            }
          >
            {t('cp.rule.addGroup')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ConditionEditor({
  condition,
  fields,
  index,
  onChange,
  onRemove,
}: {
  condition: RuleCondition;
  fields: readonly RuleField[];
  index: number;
  onChange: (c: RuleCondition) => void;
  onRemove: () => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const field = fields.find((f) => f.key === condition.field);
  const ops = opsFor(field?.type ?? 'text');
  const needsValue = condition.op !== 'empty' && condition.op !== 'not_empty';
  const n = index + 1;
  return (
    <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] items-center gap-1.5">
      <NativeSelect
        id={`${id}-f`}
        aria-label={t('cp.rule.fieldN', { n })}
        value={condition.field}
        onChange={(e) => {
          const f = fields.find((x) => x.key === e.target.value);
          const allowed = opsFor(f?.type ?? 'text');
          onChange({
            kind: 'condition',
            field: e.target.value,
            op: allowed.includes(condition.op) ? condition.op : 'eq',
            value: f?.type === 'boolean' ? true : '',
          });
        }}
      >
        {!field ? <option value={condition.field}>{condition.field}</option> : null}
        {fields.map((f) => (
          <option key={f.key} value={f.key}>
            {resolveText(f.label, locale)}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        aria-label={t('cp.rule.operatorN', { n })}
        value={condition.op}
        onChange={(e) => {
          const op = e.target.value as RuleOperator;
          onChange({
            ...condition,
            op,
            ...(op === 'in'
              ? { value: [] }
              : op === 'empty' || op === 'not_empty'
                ? { value: undefined }
                : {}),
          } as RuleCondition);
        }}
      >
        {RULE_OPERATORS.filter((o) => ops.includes(o)).map((o) => (
          <option key={o} value={o}>
            {t(`cp.rule.op.${o === 'not_empty' ? 'notEmpty' : o}`)}
          </option>
        ))}
      </NativeSelect>
      {!needsValue ? (
        <span />
      ) : field?.type === 'boolean' ? (
        <NativeSelect
          aria-label={t('cp.rule.valueN', { n })}
          value={String(condition.value ?? true)}
          onChange={(e) => onChange({ ...condition, value: e.target.value === 'true' })}
        >
          <option value="true">{t('form.yes')}</option>
          <option value="false">{t('form.no')}</option>
        </NativeSelect>
      ) : field?.type === 'select' && field.options?.length ? (
        <NativeSelect
          aria-label={t('cp.rule.valueN', { n })}
          multiple={condition.op === 'in'}
          value={
            condition.op === 'in'
              ? (Array.isArray(condition.value) ? condition.value : []).map(String)
              : String(condition.value ?? '')
          }
          className={condition.op === 'in' ? 'h-20' : undefined}
          onChange={(e) =>
            onChange({
              ...condition,
              value:
                condition.op === 'in'
                  ? Array.from(e.target.selectedOptions).map((o) => o.value)
                  : e.target.value,
            })
          }
        >
          {condition.op !== 'in' ? <option value="">{t('form.select')}</option> : null}
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {resolveText(o.label, locale)}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <Input
          aria-label={t('cp.rule.valueN', { n })}
          type={field?.type === 'date' ? 'date' : 'text'}
          inputMode={field && NUMERIC.has(field.type) ? 'decimal' : undefined}
          value={
            Array.isArray(condition.value)
              ? condition.value.join(',')
              : String(condition.value ?? '')
          }
          onChange={(e) => onChange({ ...condition, value: coerce(field, e.target.value) })}
        />
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={t('cp.rule.removeN', { n })}
        onClick={onRemove}
      >
        <TrashIcon aria-hidden className="size-4" />
      </Button>
    </div>
  );
}
