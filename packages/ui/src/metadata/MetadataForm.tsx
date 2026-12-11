'use client';
// Metadata form renderer (03 §6, P2-09): renders an effective FormDefinition for an entity —
// tabs → sections (1–4 columns) → fields / child tables / registered components / notes — and
// applies the rules LIVE with the same code the server runs (`@nexus/core-metadata`):
// `visibleIf` of tabs and sections, per-field hidden / required / readOnly (also conditional),
// formulas recomputed as values change. Field access from the API (`read`/`mask`) shows values
// read-only. Controlled: the app owns the record, saves it and passes server errors back.
import {
  condition,
  type EntityDefinition,
  type FieldDefinition,
  fieldFlags,
  type FieldOverrides,
  type FormDefinition,
  type FormItem,
  resolveText,
  type RuleContext,
  withFormulas,
} from '@nexus/core-metadata';
import { useMemo } from 'react';

import { FormField } from '../composites/FormField.js';
import { cn } from '../lib/cn.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../primitives/tabs.js';
import { ChildTable } from './ChildTable.js';
import { FieldDisplay, FieldInput } from './FieldInput.js';
import type { ComponentRegistry, FieldLevel, LookupSearch, RendererBase } from './types.js';

export interface MetadataFormProps extends RendererBase {
  entity: EntityDefinition;
  form: FormDefinition;
  /** Child entity definitions by table-field key (`/meta/entities` `children`). */
  children?: Record<string, EntityDefinition>;
  record: Record<string, unknown>;
  onChange: (record: Record<string, unknown>) => void;
  mode: 'create' | 'edit' | 'view';
  ctx: RuleContext;
  /** Per field key, from the API; absent = edit. */
  fieldAccess?: Record<string, FieldLevel>;
  /** Field errors by path (`amount`, `lines[1].qty`), already translated. */
  errors?: Record<string, string>;
  /** Lookup titles from the API (`{ project_id: { <id>: 'Green View' } }`). */
  titles?: Record<string, Record<string, string>>;
  search?: LookupSearch;
  components?: ComponentRegistry;
  /** Whole form read-only (no permission, read-only data). */
  readOnly?: boolean;
}

const GRID: Record<number, string> = {
  1: 'md:grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-4',
};
const SPAN: Record<number, string> = {
  1: 'md:col-span-1',
  2: 'md:col-span-2',
  3: 'md:col-span-3',
  4: 'md:col-span-4',
};

export function MetadataForm(props: MetadataFormProps) {
  const {
    entity,
    form,
    record,
    onChange,
    mode,
    ctx,
    locale,
    labels,
    errors = {},
    fieldAccess = {},
    titles = {},
    components = {},
  } = props;
  const values = useMemo(() => withFormulas(entity, record, ctx), [entity, record, ctx]);
  const fields = useMemo(() => new Map(entity.fields.map((f) => [f.key, f])), [entity]);
  const viewing = mode === 'view' || props.readOnly === true;

  const set = (changes: Record<string, unknown>) => onChange({ ...record, ...changes });

  const tabs = form.layout.tabs.filter((t) => !t.visibleIf || condition(t.visibleIf, values, ctx));
  const body = (tab: (typeof tabs)[number]) =>
    tab.sections
      .filter((s) => !s.visibleIf || condition(s.visibleIf, values, ctx))
      .map((section) => {
        const items = section.items
          .map((item, i) => renderItem(item, `${section.key}-${i}`, section.columns))
          .filter(Boolean);
        if (!items.length) return null;
        return (
          <section
            key={section.key}
            aria-labelledby={section.label ? `sec-${tab.key}-${section.key}` : undefined}
            className="flex flex-col gap-3"
          >
            {section.label ? (
              <h3
                id={`sec-${tab.key}-${section.key}`}
                className="text-sm font-semibold text-muted-foreground"
              >
                {resolveText(section.label, locale)}
              </h3>
            ) : null}
            <div className={cn('grid grid-cols-1 gap-x-4 gap-y-3', GRID[section.columns])}>
              {items}
            </div>
          </section>
        );
      });

  function renderItem(item: FormItem, key: string, columns: number) {
    if ('html' in item) {
      return (
        <p key={key} className={cn('text-sm text-muted-foreground', SPAN[columns])}>
          {resolveText(item.html, locale)}
        </p>
      );
    }
    if ('component' in item) {
      const Component = components[item.component];
      return (
        <div key={key} className={cn(SPAN[item.colSpan ?? columns])}>
          {Component ? (
            <Component
              record={values}
              metadata={{ entity: entity.key, form: form.key }}
              ctx={ctx}
              props={item.props ?? {}}
              readOnly={viewing}
              onChange={set}
              titles={titles}
              errors={errors}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{labels.unsupported}</p>
          )}
        </div>
      );
    }
    if ('childTable' in item) {
      const field = fields.get(item.childTable);
      if (!field?.table) return null;
      return renderChildTable(field, item.columns, item.editable, key, columns);
    }
    const field = fields.get(item.field);
    if (!field) return null;
    // A child table placed as a plain field still renders as a table (never as raw rows).
    if (field.type === 'table' && field.table)
      return renderChildTable(field, [], true, key, columns);
    return renderField(field, item.overrides ?? {}, key, item.colSpan);
  }

  /** `columns` empty = the child entity's own columns. */
  function renderChildTable(
    field: FieldDefinition,
    columns: string[],
    editableItem: boolean,
    key: string,
    span: number,
  ) {
    const child = props.children?.[field.key];
    if (!field.table || !child) return null;
    const flags = fieldFlags(field, values, ctx);
    if (flags.hidden) return null;
    return (
      <div key={key} className={cn('flex flex-col gap-1.5', SPAN[span])}>
        <span className="text-sm font-medium">
          {resolveText(field.label, locale)}
          {flags.required ? (
            <span className="text-danger" aria-label={labels.required}>
              {' '}
              *
            </span>
          ) : null}
        </span>
        <ChildTable
          fieldKey={field.key}
          entity={child}
          columns={columns}
          parentField={field.table.parentField}
          rows={
            Array.isArray(values[field.key]) ? (values[field.key] as Record<string, unknown>[]) : []
          }
          onChange={(rows) => set({ [field.key]: rows })}
          editable={!viewing && editableItem && (fieldAccess[field.key] ?? 'edit') === 'edit'}
          locale={locale}
          labels={labels}
          errors={errors}
          search={props.search}
          titles={titles}
        />
      </div>
    );
  }

  function renderField(
    field: FieldDefinition,
    overrides: FieldOverrides,
    key: string,
    colSpan?: number,
  ) {
    const flags = fieldFlags(field, values, ctx, overrides);
    if (flags.hidden) return null;
    const level = fieldAccess[field.key] ?? 'edit';
    const label = resolveText(overrides.label ?? field.label, locale);
    const help = overrides.help ?? field.help;
    const editable =
      !viewing &&
      level === 'edit' &&
      !flags.readOnly &&
      !(mode === 'edit' && field.system && field.readOnly === true);
    const error = errors[field.key];
    return (
      <div key={key} className={cn(colSpan ? SPAN[colSpan] : undefined)} data-field={field.key}>
        <FormField
          label={
            <>
              {label}
              {flags.required && editable ? (
                <span className="text-danger" aria-label={labels.required}>
                  {' '}
                  *
                </span>
              ) : null}
            </>
          }
          {...(help ? { hint: resolveText(help, locale) } : {})}
          {...(error ? { error } : {})}
        >
          {(control) =>
            editable ? (
              <FieldInput
                field={field}
                value={values[field.key] ?? null}
                onChange={(v) => set({ [field.key]: v })}
                locale={locale}
                labels={labels}
                id={control.id}
                invalid={control['aria-invalid'] === true}
                describedBy={control['aria-describedby']}
                lookupTitle={
                  field.lookup ? (titles[field.key]?.[String(values[field.key])] ?? null) : null
                }
                search={
                  field.lookup && props.search
                    ? (q) => props.search!(field.lookup!.entity, q)
                    : undefined
                }
              />
            ) : (
              <div
                id={control.id}
                aria-describedby={control['aria-describedby']}
                className="min-h-control py-2 text-sm"
              >
                <FieldDisplay
                  field={field}
                  value={values[field.key]}
                  locale={locale}
                  labels={labels}
                  lookupTitle={
                    field.lookup ? (titles[field.key]?.[String(values[field.key])] ?? null) : null
                  }
                />
              </div>
            )
          }
        </FormField>
      </div>
    );
  }

  if (tabs.length === 1) {
    return <div className="flex flex-col gap-6">{body(tabs[0]!)}</div>;
  }
  return (
    <Tabs defaultValue={tabs[0]?.key}>
      <TabsList>
        {tabs.map((t) => (
          <TabsTrigger key={t.key} value={t.key}>
            {resolveText(t.label, locale)}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent
          key={t.key}
          value={t.key}
          forceMount
          className="mt-4 flex flex-col gap-6 data-[state=inactive]:hidden"
        >
          {body(t)}
        </TabsContent>
      ))}
    </Tabs>
  );
}
