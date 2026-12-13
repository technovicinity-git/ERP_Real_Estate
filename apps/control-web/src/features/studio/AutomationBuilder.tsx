'use client';
// Studio · Automation builder (docs/04 §3.1 (7), 03 §9, P3-10): trigger (a record is created /
// updated / deleted / moves through a transition; a schedule with cron presets; a domain event)
// → condition (visual rule) → actions. Saves a `putAutomation` operation.
import { DATE_RELATIVE_VALUES } from '@nexus/contracts';
import { type Action, type AutomationInput, isValidCron, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { Checkbox, Input, NativeSelect } from '@nexus/ui';

import { ActionsEditor } from './ActionsEditor';
import { I18nInputs, Prop } from './kit';
import { type DesignerProps, ObjectDesigner } from './ObjectDesigner';
import { asText, omit } from './ops';
import { RuleBuilder } from './RuleBuilder';

type Automation = AutomationInput & { key: string };

const CRON_PRESETS = [
  { cron: '0 9 * * *', key: 'daily9' },
  { cron: '0 9 * * 0', key: 'weekly' },
  { cron: '0 9 1 * *', key: 'monthly' },
  { cron: '0 * * * *', key: 'hourly' },
] as const;

export function AutomationBuilder(props: DesignerProps) {
  const { t, locale } = useI18n();
  return (
    <ObjectDesigner<Automation>
      kind="automation"
      props={props}
      title={t('cp.studio.auto.title')}
      newLabel={t('cp.studio.auto.new')}
      pickHint={t('cp.studio.auto.pickHint')}
      meta={(a) => ('entity' in a.trigger ? a.trigger.entity : a.trigger.event)}
      needsEntity
      build={({ key, label, entity }) => ({
        key,
        label,
        enabled: false,
        trigger: { type: 'record', entity, on: 'create' },
        actions: [{ type: 'notify', users: { var: 'created_by' }, message: label }],
      })}
      editor={({ value: a, set, live, canEdit, advanced }) => {
        const disabled = !canEdit;
        const tr = a.trigger;
        const entity = 'entity' in tr ? tr.entity : null;
        const e = entity ? live.entities.find((x) => x.key === entity) : undefined;
        const wf = e?.workflow ? live.workflows.find((w) => w.key === e.workflow) : undefined;
        const ruleFields = (e?.fields ?? [])
          .filter((f) => !['table', 'json'].includes(f.type))
          .map((f) => ({ key: f.key, type: f.type, label: f.label, options: f.options }));
        const setTrigger = (next: Automation['trigger']) => set({ ...a, trigger: next });
        return (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <I18nInputs
                label={t('cp.studio.kit.label')}
                value={a.label}
                required={false}
                onChange={(label) => set({ ...a, label })}
                disabled={disabled}
              />
              <label className="flex items-center gap-2 self-start text-sm">
                <Checkbox
                  disabled={disabled}
                  checked={a.enabled}
                  onCheckedChange={(c) => set({ ...a, enabled: c === true })}
                />
                {t('cp.studio.auto.enabled')}
              </label>
            </div>
            <fieldset className="flex flex-col gap-3 rounded-md border p-3" disabled={disabled}>
              <legend className="px-1 text-sm font-medium">{t('cp.studio.auto.trigger')}</legend>
              <Prop label={t('cp.studio.auto.when')}>
                {(id) => (
                  <NativeSelect
                    id={id}
                    value={tr.type}
                    onChange={(ev) => {
                      const type = ev.target.value;
                      const ent = entity ?? live.entities[0]?.key ?? 'x.item';
                      setTrigger(
                        type === 'record'
                          ? { type: 'record', entity: ent, on: 'create' }
                          : type === 'schedule'
                            ? {
                                type: 'schedule',
                                cron: '0 9 * * *',
                                entity: ent,
                                filter: { field: 'id', op: 'not_null' },
                              }
                            : { type: 'event', event: 'core_admin.user.created' },
                      );
                      if (type === 'event')
                        set((prev) => ({
                          ...prev,
                          actions: prev.actions.filter((x) => x.type !== 'set_field'),
                        }));
                    }}
                  >
                    <option value="record">{t('cp.studio.auto.onRecord')}</option>
                    <option value="schedule">{t('cp.studio.auto.onSchedule')}</option>
                    <option value="event">{t('cp.studio.auto.onEvent')}</option>
                  </NativeSelect>
                )}
              </Prop>
              {tr.type !== 'event' ? (
                <Prop label={t('cp.studio.kit.entity')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      value={tr.entity}
                      onChange={(ev) => setTrigger({ ...tr, entity: ev.target.value })}
                    >
                      {live.entities.map((x) => (
                        <option key={x.key} value={x.key}>
                          {resolveText(x.label, locale)}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Prop>
              ) : null}
              {tr.type === 'record' ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <Prop label={t('cp.studio.auto.on')}>
                    {(id) => (
                      <NativeSelect
                        id={id}
                        value={tr.on}
                        onChange={(ev) => {
                          const on = ev.target.value as
                            'create' | 'update' | 'delete' | 'transition';
                          setTrigger({
                            type: 'record',
                            entity: tr.entity,
                            on,
                            ...(on === 'transition'
                              ? { transition: wf?.transitions[0]?.key ?? 'submit' }
                              : {}),
                          });
                        }}
                      >
                        {(['create', 'update', 'delete', 'transition'] as const).map((o) => (
                          <option key={o} value={o} disabled={o === 'transition' && !wf}>
                            {t(`cp.studio.auto.ons.${o}`)}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </Prop>
                  {tr.on === 'transition' ? (
                    <Prop label={t('cp.studio.auto.transition')}>
                      {(id) => (
                        <NativeSelect
                          id={id}
                          value={tr.transition ?? ''}
                          onChange={(ev) => setTrigger({ ...tr, transition: ev.target.value })}
                        >
                          {(wf?.transitions ?? []).map((x) => (
                            <option key={x.key} value={x.key}>
                              {resolveText(x.label, locale)}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </Prop>
                  ) : null}
                </div>
              ) : null}
              {tr.type === 'schedule' ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <Prop label={t('cp.studio.auto.preset')}>
                    {(id) => (
                      <NativeSelect
                        id={id}
                        value={CRON_PRESETS.find((p) => p.cron === tr.cron)?.cron ?? ''}
                        onChange={(ev) =>
                          ev.target.value && setTrigger({ ...tr, cron: ev.target.value })
                        }
                      >
                        <option value="">{t('cp.studio.auto.custom')}</option>
                        {CRON_PRESETS.map((p) => (
                          <option key={p.key} value={p.cron}>
                            {t(`cp.studio.auto.presets.${p.key}`)}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </Prop>
                  <Prop
                    label={t('cp.studio.auto.cron')}
                    hint={
                      isValidCron(tr.cron)
                        ? t('cp.studio.auto.cronHint')
                        : t('cp.studio.auto.cronBad')
                    }
                  >
                    {(id) => (
                      <Input
                        id={id}
                        className="font-mono"
                        aria-invalid={!isValidCron(tr.cron) || undefined}
                        value={tr.cron}
                        onChange={(ev) => setTrigger({ ...tr, cron: ev.target.value })}
                      />
                    )}
                  </Prop>
                </div>
              ) : null}
              {tr.type === 'schedule' ? (
                <ScheduleFilter
                  filter={tr.filter as FilterCond}
                  fields={ruleFields.map((f) => ({
                    value: f.key,
                    label: resolveText(f.label, locale),
                  }))}
                  onChange={(filter) => setTrigger({ ...tr, filter })}
                />
              ) : null}
              {tr.type === 'event' ? (
                <Prop label={t('cp.studio.auto.event')} hint={t('cp.studio.auto.eventHint')}>
                  {(id) => (
                    <Input
                      id={id}
                      className="font-mono"
                      value={tr.event}
                      onChange={(ev) =>
                        setTrigger({ type: 'event', event: ev.target.value.trim() })
                      }
                    />
                  )}
                </Prop>
              ) : null}
            </fieldset>
            {entity ? (
              <RuleBuilder
                label={t('cp.studio.auto.condition')}
                fields={ruleFields}
                value={a.condition}
                advanced={advanced}
                disabled={disabled}
                onChange={(c) => {
                  const rest = omit(a, 'condition');
                  set(c ? { ...rest, condition: c } : rest);
                }}
              />
            ) : null}
            <ActionsEditor
              label={t('cp.studio.auto.actions')}
              actions={a.actions as Action[]}
              onChange={(actions) => set({ ...a, actions })}
              entity={entity}
              live={live}
              hooks={props.ctx.codeRefs.hooks}
              advanced={advanced}
              disabled={disabled}
              allowRecordActions={tr.type !== 'event'}
            />
          </>
        );
      }}
    />
  );
}

type FilterCond = { field: string; op: string; value?: unknown };
const FILTER_OPS = [
  'not_null',
  'is_null',
  'eq',
  'ne',
  'lt',
  'lte',
  'gt',
  'gte',
  'date_rel',
] as const;

/** One condition choosing the records a schedule runs on (`date_rel` for "due today" etc.). */
function ScheduleFilter({
  filter,
  fields,
  onChange,
}: {
  filter: FilterCond;
  fields: { value: string; label: string }[];
  onChange: (f: never) => void;
}) {
  const { t } = useI18n();
  const simple = typeof filter === 'object' && filter !== null && 'field' in filter;
  const f: FilterCond = simple ? filter : { field: 'id', op: 'not_null' };
  const emit = (next: FilterCond) => {
    const { value, ...rest } = next;
    onChange(
      (next.op === 'is_null' || next.op === 'not_null'
        ? rest
        : { ...rest, value: value ?? '' }) as never,
    );
  };
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <Prop label={t('cp.studio.auto.recordsWhere')}>
        {(id) => (
          <NativeSelect
            id={id}
            value={f.field}
            onChange={(e) => emit({ ...f, field: e.target.value })}
          >
            <option value="id">{t('cp.studio.auto.anyRecord')}</option>
            {fields.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </NativeSelect>
        )}
      </Prop>
      <Prop label={t('cp.studio.auto.filterOp')}>
        {(id) => (
          <NativeSelect
            id={id}
            value={f.op}
            onChange={(e) =>
              emit({
                ...f,
                op: e.target.value,
                value: e.target.value === 'date_rel' ? 'today' : f.value,
              })
            }
          >
            {FILTER_OPS.map((o) => (
              <option key={o} value={o}>
                {t(
                  `cp.studio.auto.fops.${o === 'not_null' ? 'notNull' : o === 'is_null' ? 'isNull' : o === 'date_rel' ? 'dateRel' : o}`,
                )}
              </option>
            ))}
          </NativeSelect>
        )}
      </Prop>
      {f.op === 'date_rel' ? (
        <Prop label={t('cp.studio.act.value')}>
          {(id) => (
            <NativeSelect
              id={id}
              value={asText(f.value ?? 'today')}
              onChange={(e) => emit({ ...f, value: e.target.value })}
            >
              {DATE_RELATIVE_VALUES.map((d) => (
                <option key={d} value={d}>
                  {d.replace(/_/g, ' ')}
                </option>
              ))}
            </NativeSelect>
          )}
        </Prop>
      ) : f.op !== 'is_null' && f.op !== 'not_null' ? (
        <Prop label={t('cp.studio.act.value')}>
          {(id) => (
            <Input
              id={id}
              value={asText(f.value)}
              onChange={(e) => emit({ ...f, value: e.target.value })}
            />
          )}
        </Prop>
      ) : null}
    </div>
  );
}
