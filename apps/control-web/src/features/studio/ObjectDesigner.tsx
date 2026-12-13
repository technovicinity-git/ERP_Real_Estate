'use client';
// The common frame of Studio designers that edit one keyed object at a time (views, workflows,
// automations, reports, dashboards, print templates, number series, role templates): the object
// list with draft states, a working copy with undo/redo, live validation of the draft WITH the
// working copy, Save (Ctrl+S) as one `put*` operation, restore base / hide / remove, and the
// "New" dialog. Each designer only supplies its editor.
import type { StudioContext, StudioIssue } from '@nexus/control-contracts';
import { type EffectiveMetadata, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NativeSelect,
} from '@nexus/ui';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { issuesFor, liveCheck, useLive } from './effective';
import {
  DesignerBar,
  DesktopNotice,
  I18nInputs,
  OBJECT_KEY_RULE,
  ObjectList,
  objectRows,
  PickHint,
  Problems,
  Prop,
  useHistory,
} from './kit';
import {
  findPut,
  type I18n,
  isHiddenObject,
  type Op,
  PUT_KINDS,
  type PutKind,
  putObject,
  removePut,
  setObjectHidden,
} from './ops';

export interface DesignerProps {
  ctx: StudioContext;
  ops: Op[];
  canEdit: boolean;
  advanced: boolean;
  saving: boolean;
  onSave: (ops: Op[]) => void;
  item: string | null;
  onItem: (key: string | null) => void;
}

type Keyed = { key: string; label?: I18n | undefined };

export interface EditorApi<T> {
  value: T;
  set: (next: T | ((prev: T) => T)) => void;
  live: EffectiveMetadata;
  issues: StudioIssue[];
  canEdit: boolean;
  advanced: boolean;
  isBase: boolean;
  /** The base (licensed) version of the object, if any. */
  baseValue: T | null;
}

export function ObjectDesigner<T extends Keyed>({
  kind,
  props,
  title,
  newLabel,
  pickHint,
  meta,
  needsEntity,
  build,
  editor,
  side,
  wide,
}: {
  kind: PutKind;
  props: DesignerProps;
  title: string;
  newLabel: string;
  pickHint: string;
  meta?: (o: T) => string;
  /** The "New" dialog asks for an entity. */
  needsEntity?: boolean;
  /** A new object from the dialog's answers. */
  build?: (input: { key: string; label: I18n; entity: string }, live: EffectiveMetadata) => T;
  editor: (api: EditorApi<T>) => ReactNode;
  /** Extra right-hand panel (preview, simulate…) under the problems. */
  side?: (api: EditorApi<T>) => ReactNode;
  /** Editor takes the whole width (list collapses above). */
  wide?: boolean;
}) {
  const { ctx, ops, canEdit, item, onItem } = props;
  const live = useLive(ctx, ops);
  const { collection } = PUT_KINDS[kind];
  const base = (ctx.base as unknown as Record<string, T[]>)[collection] ?? [];
  const effective = (live.metadata as unknown as Record<string, T[]>)[collection] ?? [];
  const rows = objectRows(
    base,
    effective,
    (k) => !!findPut(ops, kind, k),
    (k) => isHiddenObject(ops, kind, k),
    meta,
  );
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <DesktopNotice />
      <div
        className={
          wide
            ? 'grid gap-6 2xl:grid-cols-[15rem_minmax(0,1fr)]'
            : 'grid gap-6 xl:grid-cols-[15rem_minmax(0,1fr)]'
        }
      >
        <ObjectList
          title={title}
          rows={rows}
          selected={item}
          onSelect={onItem}
          {...(build ? { onNew: () => setCreating(true) } : {})}
          newLabel={newLabel}
          canEdit={canEdit}
        />
        {item ? (
          <ObjectEditor
            key={item}
            kind={kind}
            objectKey={item}
            props={props}
            live={live.metadata}
            editor={editor}
            side={side}
          />
        ) : (
          <PickHint text={pickHint} />
        )}
      </div>
      {build ? (
        <NewObjectDialog
          key={creating ? 'open' : 'closed'}
          open={creating}
          title={newLabel}
          onOpenChange={setCreating}
          entities={needsEntity ? live.metadata.entities : null}
          taken={rows.map((r) => r.key)}
          onCreate={(input) => {
            setCreating(false);
            props.onSave(putObject(ops, kind, build(input, live.metadata)));
            onItem(input.key);
          }}
        />
      ) : null}
    </div>
  );
}

function ObjectEditor<T extends Keyed>({
  kind,
  objectKey,
  props,
  live,
  editor,
  side,
}: {
  kind: PutKind;
  objectKey: string;
  props: DesignerProps;
  live: EffectiveMetadata;
  editor: (api: EditorApi<T>) => ReactNode;
  side: ((api: EditorApi<T>) => ReactNode) | undefined;
}) {
  const { ctx, ops, canEdit, advanced, saving, onSave, onItem } = props;
  const { t, locale } = useI18n();
  const { collection, op } = PUT_KINDS[kind];
  const original = useMemo(
    () =>
      ((live as unknown as Record<string, T[]>)[collection] ?? []).find(
        (o) => o.key === objectKey,
      ) ?? null,
    [live, collection, objectKey],
  );
  const history = useHistory<T | null>(original);
  useEffect(() => history.reset(original), [original]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = history.value;
  const nextOps = useMemo(() => (value ? putObject(ops, kind, value) : ops), [ops, kind, value]);
  const check = useMemo(() => liveCheck(ctx, nextOps), [ctx, nextOps]);
  const opIndex = nextOps.findIndex(
    (o) => o['op'] === op && (o[PUT_KINDS[kind].prop] as Keyed | undefined)?.key === objectKey,
  );
  const issues = issuesFor(check.issues, `${collection}.${objectKey}`, opIndex);
  const dirty = JSON.stringify(value) !== JSON.stringify(original);
  const baseList = (ctx.base as unknown as Record<string, T[]>)[collection] ?? [];
  const baseValue = baseList.find((o) => o.key === objectKey) ?? null;
  const isBase = baseValue !== null;
  const hidden = isHiddenObject(ops, kind, objectKey);

  if (hidden) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t('cp.studio.kit.hiddenText')}</p>
        {canEdit ? (
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSave(setObjectHidden(ops, kind, objectKey, false))}
            >
              {t('cp.studio.kit.unhide')}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  if (!value) return <PickHint text={t('cp.studio.kit.gone')} />;
  const api: EditorApi<T> = {
    value,
    set: (next) => history.set((prev) => (typeof next === 'function' ? next(prev as T) : next)),
    live: check.metadata,
    issues,
    canEdit,
    advanced,
    isBase,
    baseValue,
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DesignerBar
        title={value.label ? resolveText(value.label, locale) : value.key}
        subtitle={<span className="font-mono">{value.key}</span>}
        issues={issues}
        dirty={dirty}
        saving={saving}
        canEdit={canEdit}
        onSave={() => onSave(nextOps)}
        history={history}
      >
        {canEdit ? (
          isBase ? (
            <>
              {findPut(ops, kind, objectKey) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onSave(removePut(ops, kind, objectKey))}
                >
                  {t('cp.studio.kit.restoreBase')}
                </Button>
              ) : null}
              {PUT_KINDS[kind].hide ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onSave(setObjectHidden(ops, kind, objectKey, true))}
                >
                  {t('cp.studio.kit.hide')}
                </Button>
              ) : null}
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onSave(removePut(ops, kind, objectKey));
                onItem(null);
              }}
            >
              {t('cp.studio.kit.remove')}
            </Button>
          )
        ) : null}
      </DesignerBar>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">{editor(api)}</div>
        <aside className="flex flex-col gap-4" aria-label={t('cp.studio.kit.problems')}>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t('cp.studio.kit.problems')}</h3>
            <Problems issues={issues} />
          </div>
          {side ? side(api) : null}
        </aside>
      </div>
    </div>
  );
}

function NewObjectDialog({
  open,
  title,
  onOpenChange,
  entities,
  taken,
  onCreate,
}: {
  open: boolean;
  title: string;
  onOpenChange: (o: boolean) => void;
  entities: EffectiveMetadata['entities'] | null;
  taken: string[];
  onCreate: (input: { key: string; label: I18n; entity: string }) => void;
}) {
  const { t, locale } = useI18n();
  const [key, setKey] = useState('');
  const [label, setLabel] = useState<I18n>({ en: '' });
  const [entity, setEntity] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('cp.studio.kit.newHint')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (entities && !entity) return setError(t('cp.studio.form.pickEntity'));
            if (!OBJECT_KEY_RULE.test(key)) return setError(t('cp.studio.kit.keyInvalid'));
            if (taken.includes(key)) return setError(t('cp.studio.kit.keyTaken'));
            if (!label.en.trim()) return setError(t('cp.studio.form.labelRequired'));
            onCreate({ key, label, entity });
          }}
        >
          {entities ? (
            <Prop label={t('cp.studio.kit.entity')}>
              {(id) => (
                <NativeSelect
                  id={id}
                  value={entity}
                  onChange={(e) => {
                    setEntity(e.target.value);
                    if (!key) setKey(`${e.target.value.split('.')[1] ?? 'item'}.custom`);
                  }}
                >
                  <option value="">{t('form.select')}</option>
                  {entities.map((e) => (
                    <option key={e.key} value={e.key}>
                      {resolveText(e.label, locale)} ({e.key})
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Prop>
          ) : null}
          <Prop label={t('cp.studio.kit.key')} hint={t('cp.studio.kit.keyHint')}>
            {(id) => (
              <Input
                id={id}
                className="font-mono"
                value={key}
                onChange={(e) => setKey(e.target.value.trim())}
              />
            )}
          </Prop>
          <I18nInputs label={t('cp.studio.kit.label')} value={label} onChange={setLabel} />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('cp.cancel')}
            </Button>
            <Button type="submit">{t('cp.studio.kit.create')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Field choices of an entity for pickers (with paths through lookups when `depth` > 0). */
export function fieldOptions(
  live: EffectiveMetadata,
  entity: string,
  locale: 'en' | 'bn',
  filter?: (type: string) => boolean,
) {
  const e = live.entities.find((x) => x.key === entity);
  return (e?.fields ?? [])
    .filter((f) => f.type !== 'table' && (!filter || filter(f.type)))
    .map((f) => ({
      value: f.storage === 'cf' && !e?.isCustom ? `cf.${f.key}` : f.key,
      label: resolveText(f.label, locale),
      type: f.type,
    }));
}
