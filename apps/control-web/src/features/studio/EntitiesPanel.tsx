'use client';
// Studio · Entities and the field editor (04 §3.1 (2–3), P3-08): base and custom entities of the
// instance; per entity its base fields (rename, required, hide) and custom fields (add, edit,
// remove), with a type-aware panel; "New custom entity" wizard. Every change saves the draft and
// is validated on the server with the runtime's own rules.
import type { StudioContext } from '@nexus/control-contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, SearchIcon } from '@nexus/icons';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '@nexus/ui';
import { useId, useMemo, useState } from 'react';
import { z } from 'zod';

import { Field, SelectField, useZodForm } from '../../lib/form';
import {
  addCustomEntity,
  basePatch,
  customEntityKeys,
  type FieldInput,
  type I18n,
  isAddField,
  isHidden,
  type Op,
  patchBaseField,
  removeCustomEntity,
  removeCustomField,
  setBaseFieldHidden,
  setCustomField,
} from './ops';

interface EntityDef {
  key: string;
  label: I18n;
  labelPlural?: I18n;
  isCustom?: boolean;
  fields: {
    key: string;
    type: string;
    label: I18n;
    required?: unknown;
    hidden?: unknown;
    storage?: string;
    options?: { value: string; label: I18n }[];
    lookup?: { entity: string };
  }[];
}

export const CUSTOM_FIELD_TYPES = [
  'text',
  'textarea',
  'int',
  'decimal',
  'money',
  'date',
  'boolean',
  'select',
  'lookup',
  'email',
  'phone',
] as const;

export function EntitiesPanel({
  ctx,
  canEdit,
  onSave,
  saving,
}: {
  ctx: StudioContext;
  canEdit: boolean;
  onSave: (ops: Op[]) => void;
  saving: boolean;
}) {
  const { t, locale } = useI18n();
  const ops = ctx.draft.operations as Op[];
  const entities = ctx.effectiveEntities as unknown as EntityDef[];
  const baseKeys = new Set((ctx.baseEntities as unknown as EntityDef[]).map((e) => e.key));
  const customKeys = new Set(customEntityKeys(ops));
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string>(entities[0]?.key ?? '');
  const [newEntity, setNewEntity] = useState(false);
  const shown = entities.filter(
    (e) => !q || `${e.key} ${resolveText(e.label, locale)}`.toLowerCase().includes(q.toLowerCase()),
  );
  const entity = entities.find((e) => e.key === selected) ?? null;
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <section aria-labelledby="entities-heading" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 id="entities-heading" className="text-base font-semibold">
            {t('cp.studio.entities')}
          </h2>
          {canEdit ? (
            <Button size="sm" variant="outline" onClick={() => setNewEntity(true)}>
              <PlusIcon size={16} />
              {t('cp.studio.newEntity')}
            </Button>
          ) : null}
        </div>
        <div className="relative">
          <SearchIcon
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('cp.studio.searchEntities')}
            aria-label={t('cp.studio.searchEntities')}
            className="ps-9"
          />
        </div>
        <ul
          className="flex max-h-[60vh] flex-col overflow-y-auto rounded-card border p-1"
          aria-label={t('cp.studio.entities')}
        >
          {shown.map((e) => (
            <li key={e.key}>
              <button
                type="button"
                aria-current={e.key === selected ? 'true' : undefined}
                onClick={() => setSelected(e.key)}
                className="flex w-full flex-col items-start rounded-control px-3 py-2 text-start text-sm hover:bg-surface-muted aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground"
              >
                <span className="font-medium">{resolveText(e.label, locale)}</span>
                <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                  {e.key}
                  {customKeys.has(e.key) ? (
                    <Badge variant="secondary">{t('cp.studio.custom')}</Badge>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {entity ? (
        <FieldsPanel
          key={entity.key}
          entity={entity}
          isBase={baseKeys.has(entity.key)}
          isCustomEntity={customKeys.has(entity.key)}
          ops={ops}
          entities={entities}
          canEdit={canEdit}
          saving={saving}
          onSave={onSave}
          onRemoveEntity={() => {
            onSave(removeCustomEntity(ops, entity.key));
            setSelected(entities[0]?.key ?? '');
          }}
        />
      ) : (
        <EmptyState title={t('cp.studio.pickEntity')} description={t('cp.studio.pickEntityHint')} />
      )}
      <NewEntityDialog
        open={newEntity}
        onOpenChange={setNewEntity}
        existing={new Set(entities.map((e) => e.key))}
        onCreate={(input) => {
          onSave(addCustomEntity(ops, input));
          setSelected(`x.${input.name}`);
          setNewEntity(false);
        }}
      />
    </div>
  );
}

function FieldsPanel({
  entity,
  isBase,
  isCustomEntity,
  ops,
  entities,
  canEdit,
  saving,
  onSave,
  onRemoveEntity,
}: {
  entity: EntityDef;
  isBase: boolean;
  isCustomEntity: boolean;
  ops: Op[];
  entities: EntityDef[];
  canEdit: boolean;
  saving: boolean;
  onSave: (ops: Op[]) => void;
  onRemoveEntity: () => void;
}) {
  const { t, locale } = useI18n();
  const [editing, setEditing] = useState<
    { mode: 'custom'; field: FieldInput | null } | { mode: 'base'; key: string } | null
  >(null);
  // Fields hidden in the draft are absent from the effective entity: list them from the base.
  const customField = (key: string) =>
    isCustomEntity || ops.some((o) => isAddField(o, entity.key, key));
  const hiddenBase = isBase
    ? ops
        .filter((o) => o['op'] === 'hideField' && o['entity'] === entity.key)
        .map((o) => String(o['field']))
    : [];
  return (
    <section aria-labelledby="fields-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="fields-heading" className="text-base font-semibold">
            {resolveText(entity.label, locale)}{' '}
            <span className="font-mono text-xs font-normal text-muted-foreground">
              {entity.key}
            </span>
          </h2>
          <p className="text-sm text-muted-foreground">
            {isCustomEntity ? t('cp.studio.customEntityHint') : t('cp.studio.baseEntityHint')}
          </p>
        </div>
        {canEdit ? (
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => setEditing({ mode: 'custom', field: null })}
              disabled={saving}
            >
              <PlusIcon size={16} />
              {t('cp.studio.addField')}
            </Button>
            {isCustomEntity ? (
              <Button
                size="sm"
                variant="outline"
                className="text-danger"
                onClick={onRemoveEntity}
                disabled={saving}
              >
                {t('cp.studio.removeEntity')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="relative overflow-x-auto rounded-card border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('cp.studio.field')}</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                {t('cp.studio.type')}
              </TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                {t('cp.studio.source')}
              </TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                {t('cp.studio.required')}
              </TableHead>
              <TableHead scope="col">
                <span className="sr-only">{t('cp.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entity.fields.map((f) => {
              const custom = customField(f.key);
              return (
                <TableRow key={f.key}>
                  <TableCell>
                    <span className="font-medium">{resolveText(f.label, locale)}</span>{' '}
                    <span className="font-mono text-xs text-muted-foreground">{f.key}</span>
                    {/* Small screens: type and source under the name (their columns are hidden). */}
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground md:hidden">
                      {t(`cp.studio.types.${f.type}` as 'cp.studio.types.text')}
                      {custom ? <Badge variant="secondary">{t('cp.studio.custom')}</Badge> : null}
                    </span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {t(`cp.studio.types.${f.type}` as 'cp.studio.types.text')}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {custom ? (
                      <Badge variant="secondary">{t('cp.studio.custom')}</Badge>
                    ) : (
                      <Badge variant="outline">{t('cp.studio.base')}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {f.required === true
                      ? t('form.yes')
                      : f.required
                        ? t('cp.studio.conditional')
                        : t('form.no')}
                  </TableCell>
                  <TableCell className="text-end">
                    {canEdit ? (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          aria-label={t('cp.studio.editField', {
                            name: resolveText(f.label, locale),
                          })}
                          onClick={() =>
                            setEditing(
                              custom
                                ? {
                                    mode: 'custom',
                                    field: {
                                      key: f.key,
                                      type: f.type,
                                      label: f.label,
                                      required: f.required === true,
                                      ...(f.options ? { options: f.options } : {}),
                                      ...(f.lookup ? { lookup: f.lookup } : {}),
                                    },
                                  }
                                : { mode: 'base', key: f.key },
                            )
                          }
                        >
                          {t('cp.studio.edit')}
                        </Button>
                        {custom && !(isCustomEntity && f.key === 'name') ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-danger"
                            disabled={saving}
                            aria-label={t('cp.studio.removeField', {
                              name: resolveText(f.label, locale),
                            })}
                            onClick={() => onSave(removeCustomField(ops, entity.key, f.key))}
                          >
                            {t('cp.studio.remove')}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
            {hiddenBase.map((key) => (
              <TableRow key={`hidden-${key}`} className="text-muted-foreground">
                <TableCell>
                  <span className="font-mono text-xs">{key}</span>{' '}
                  <Badge variant="outline">{t('cp.studio.hidden')}</Badge>
                </TableCell>
                <TableCell colSpan={3} className="hidden md:table-cell">
                  {t('cp.studio.hiddenHint')}
                </TableCell>
                <TableCell className="text-end">
                  {canEdit ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={() => onSave(setBaseFieldHidden(ops, entity.key, key, false))}
                    >
                      {t('cp.studio.show')}
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {editing?.mode === 'custom' ? (
        <CustomFieldDialog
          entity={entity}
          entities={entities}
          field={editing.field}
          onClose={() => setEditing(null)}
          onSave={(field) => {
            onSave(setCustomField(ops, entity.key, field));
            setEditing(null);
          }}
        />
      ) : null}
      {editing?.mode === 'base' ? (
        <BaseFieldDialog
          entityKey={entity.key}
          field={entity.fields.find((f) => f.key === editing.key)!}
          ops={ops}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            onSave(next);
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}

const KEY_RULE = /^[a-z][a-z0-9_]{0,62}$/;

const CustomFieldSchema = z.object({
  key: z.string().trim().regex(KEY_RULE, 'cp.studio.keyRule'),
  labelEn: z.string().trim().min(1, 'form.required').max(120),
  labelBn: z.string().trim().max(120),
  type: z.enum(CUSTOM_FIELD_TYPES),
  required: z.boolean(),
  options: z.string(),
  lookup: z.string(),
});

/** `value | English | বাংলা` per line → options. */
export function parseOptions(text: string): { value: string; label: I18n }[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [value = '', en = '', bn = ''] = line.split('|').map((p) => p.trim());
      return { value, label: bn ? { en: en || value, bn } : { en: en || value } };
    });
}

function CustomFieldDialog({
  entity,
  entities,
  field,
  onClose,
  onSave,
}: {
  entity: EntityDef;
  entities: EntityDef[];
  field: FieldInput | null;
  onClose: () => void;
  onSave: (f: FieldInput) => void;
}) {
  const { t, locale } = useI18n();
  const taken = new Set(entity.fields.map((f) => f.key));
  const form = useZodForm(CustomFieldSchema, {
    defaultValues: {
      key: field?.key ?? '',
      labelEn: field?.label.en ?? '',
      labelBn: field?.label.bn ?? '',
      type: (field?.type as (typeof CUSTOM_FIELD_TYPES)[number] | undefined) ?? 'text',
      required: field?.required ?? false,
      options: (field?.options ?? [])
        .map((o) => [o.value, o.label.en, o.label.bn].filter(Boolean).join(' | '))
        .join('\n'),
      lookup: field?.lookup?.entity ?? '',
    },
  });
  const type = form.watch('type');
  const requiredId = useId();
  const submit = form.handleSubmit((v) => {
    if (!field && taken.has(v.key)) {
      form.setError('key', { type: 'server', message: t('cp.studio.keyTaken') });
      return;
    }
    const options = parseOptions(v.options);
    if (type === 'select' && !options.length) {
      form.setError('options', { type: 'server', message: t('cp.studio.optionsRule') });
      return;
    }
    if (type === 'lookup' && !v.lookup) {
      form.setError('lookup', { type: 'server', message: t('form.required') });
      return;
    }
    onSave({
      key: v.key,
      type: v.type,
      label: v.labelBn ? { en: v.labelEn, bn: v.labelBn } : { en: v.labelEn },
      required: v.required,
      ...(type === 'select' ? { options } : {}),
      ...(type === 'lookup' ? { lookup: { entity: v.lookup } } : {}),
    });
  });
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('cp.cancel')} className="max-w-lg">
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              {field ? t('cp.studio.editCustomField') : t('cp.studio.addField')}
            </DialogTitle>
            <DialogDescription>
              {t('cp.studio.customFieldHint', { entity: resolveText(entity.label, locale) })}
            </DialogDescription>
          </DialogHeader>
          <Field form={form} name="key" label={t('cp.studio.key')} hint={t('cp.studio.keyHint')}>
            {(p) => (
              <Input
                {...p}
                className="font-mono"
                disabled={Boolean(field)}
                autoCapitalize="none"
                spellCheck={false}
              />
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field form={form} name="labelEn" label={t('cp.studio.labelEn')}>
              {(p) => <Input {...p} />}
            </Field>
            <Field form={form} name="labelBn" label={t('cp.studio.labelBn')}>
              {(p) => <Input {...p} lang="bn" />}
            </Field>
          </div>
          <SelectField
            form={form}
            name="type"
            label={t('cp.studio.type')}
            disabled={Boolean(field)}
            options={CUSTOM_FIELD_TYPES.map((x) => ({
              value: x,
              label: t(`cp.studio.types.${x}`),
            }))}
          />
          {type === 'select' ? (
            <Field
              form={form}
              name="options"
              label={t('cp.studio.options')}
              hint={t('cp.studio.optionsHint')}
            >
              {(p) => <Textarea {...p} rows={4} className="font-mono" />}
            </Field>
          ) : null}
          {type === 'lookup' ? (
            <SelectField
              form={form}
              name="lookup"
              label={t('cp.studio.lookupTarget')}
              options={entities
                .filter((e) => e.key !== entity.key)
                .map((e) => ({
                  value: e.key,
                  label: `${resolveText(e.label, locale)} (${e.key})`,
                }))}
            />
          ) : null}
          <div className="flex items-center gap-3">
            <Checkbox
              id={requiredId}
              checked={form.watch('required')}
              onCheckedChange={(v) => form.setValue('required', v === true)}
            />
            <label htmlFor={requiredId} className="text-sm">
              {t('cp.studio.requiredLabel')}
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cp.cancel')}
            </Button>
            <Button type="submit">{t('cp.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BaseFieldDialog({
  entityKey,
  field,
  ops,
  onClose,
  onSave,
}: {
  entityKey: string;
  field: EntityDef['fields'][number];
  ops: Op[];
  onClose: () => void;
  onSave: (ops: Op[]) => void;
}) {
  const { t } = useI18n();
  const current = basePatch(ops, entityKey, field.key);
  const [en, setEn] = useState(current.label?.en ?? '');
  const [bn, setBn] = useState(current.label?.bn ?? '');
  const [required, setRequired] = useState<boolean>(current.required ?? field.required === true);
  const [hidden, setHidden] = useState(isHidden(ops, entityKey, field.key));
  const ids = { en: useId(), bn: useId(), req: useId(), hid: useId() };
  const save = () => {
    const label = en.trim()
      ? bn.trim()
        ? { en: en.trim(), bn: bn.trim() }
        : { en: en.trim() }
      : undefined;
    const requiredPatch = required !== (field.required === true) ? required : undefined;
    let next = patchBaseField(ops, entityKey, field.key, {
      ...(label ? { label } : {}),
      ...(requiredPatch !== undefined ? { required: requiredPatch } : {}),
    });
    next = setBaseFieldHidden(next, entityKey, field.key, hidden);
    onSave(next);
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <DialogHeader>
          <DialogTitle>{t('cp.studio.editBaseField', { name: field.label.en })}</DialogTitle>
          <DialogDescription>{t('cp.studio.baseFieldHint')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.en} className="text-sm font-medium">
              {t('cp.studio.labelEn')}
            </label>
            <Input
              id={ids.en}
              value={en}
              placeholder={field.label.en}
              onChange={(e) => setEn(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.bn} className="text-sm font-medium">
              {t('cp.studio.labelBn')}
            </label>
            <Input
              id={ids.bn}
              value={bn}
              placeholder={field.label.bn ?? ''}
              lang="bn"
              onChange={(e) => setBn(e.target.value)}
            />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Checkbox
            id={ids.req}
            checked={required}
            onCheckedChange={(v) => setRequired(v === true)}
          />
          <label htmlFor={ids.req} className="text-sm">
            {t('cp.studio.requiredLabel')}
          </label>
        </div>
        <div className="flex items-center gap-3">
          <Checkbox id={ids.hid} checked={hidden} onCheckedChange={(v) => setHidden(v === true)} />
          <label htmlFor={ids.hid} className="text-sm">
            {t('cp.studio.hideLabel')}
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('cp.cancel')}
          </Button>
          <Button type="button" onClick={save}>
            {t('cp.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const NewEntitySchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,40}$/, 'cp.studio.keyRule'),
  labelEn: z.string().trim().min(1, 'form.required'),
  labelBn: z.string().trim(),
  pluralEn: z.string().trim().min(1, 'form.required'),
  pluralBn: z.string().trim(),
  titleEn: z.string().trim().min(1, 'form.required'),
  scope: z.enum(['company', 'tenant']),
});

function NewEntityDialog({
  open,
  onOpenChange,
  existing,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: Set<string>;
  onCreate: (input: Parameters<typeof addCustomEntity>[1]) => void;
}) {
  const { t } = useI18n();
  const form = useZodForm(NewEntitySchema, {
    defaultValues: {
      name: '',
      labelEn: '',
      labelBn: '',
      pluralEn: '',
      pluralBn: '',
      titleEn: '',
      scope: 'company',
    },
  });
  const name = form.watch('name');
  const preview = useMemo(() => (name ? `x.${name} · x_${name}` : ''), [name]);
  const submit = form.handleSubmit((v) => {
    if (existing.has(`x.${v.name}`)) {
      form.setError('name', { type: 'server', message: t('cp.studio.keyTaken') });
      return;
    }
    const tr = (en: string, bn: string) => (bn ? { en, bn } : { en });
    onCreate({
      name: v.name,
      label: tr(v.labelEn, v.labelBn),
      labelPlural: tr(v.pluralEn, v.pluralBn),
      titleLabel: { en: v.titleEn },
      scope: v.scope,
    });
    form.reset();
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')} className="max-w-lg">
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t('cp.studio.newEntity')}</DialogTitle>
            <DialogDescription>{t('cp.studio.newEntityHint')}</DialogDescription>
          </DialogHeader>
          <Field
            form={form}
            name="name"
            label={t('cp.studio.entityName')}
            hint={preview || t('cp.studio.entityNameHint')}
          >
            {(p) => <Input {...p} className="font-mono" autoCapitalize="none" spellCheck={false} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field form={form} name="labelEn" label={t('cp.studio.singularEn')}>
              {(p) => <Input {...p} />}
            </Field>
            <Field form={form} name="labelBn" label={t('cp.studio.singularBn')}>
              {(p) => <Input {...p} lang="bn" />}
            </Field>
            <Field form={form} name="pluralEn" label={t('cp.studio.pluralEn')}>
              {(p) => <Input {...p} />}
            </Field>
            <Field form={form} name="pluralBn" label={t('cp.studio.pluralBn')}>
              {(p) => <Input {...p} lang="bn" />}
            </Field>
          </div>
          <Field
            form={form}
            name="titleEn"
            label={t('cp.studio.titleField')}
            hint={t('cp.studio.titleFieldHint')}
          >
            {(p) => <Input {...p} />}
          </Field>
          <SelectField
            form={form}
            name="scope"
            label={t('cp.studio.scope')}
            options={[
              { value: 'company', label: t('cp.studio.scopeCompany') },
              { value: 'tenant', label: t('cp.studio.scopeTenant') },
            ]}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cp.cancel')}
            </Button>
            <Button type="submit">{t('cp.create')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
