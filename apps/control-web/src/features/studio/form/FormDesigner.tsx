'use client';
// Studio · Form designer (docs/04 §3.1 (4), wireframe studio-form-designer.md, P3-09).
// Three panes: palette (fields not yet placed, layout pieces, child tables, registered
// components) · canvas (tabs → sections → items, drag & drop) · properties (form, tab, section or
// item, with the visual rule builder). Keyboard alternative to dragging: focus an item, Space to
// pick it up, arrow keys to move (across sections and tabs), Space to drop, Escape to cancel; the
// ⋯ menu offers Move to, Duplicate, Rules and Remove. Ctrl+Z / Ctrl+Shift+Z undo/redo, Ctrl+S
// saves to the draft (`putForm`). Live validation uses the runtime's merge + the Studio checks.
import type { StudioContext } from '@nexus/control-contracts';
import {
  type EntityDefinition,
  type FieldDefinition,
  type FormDefinition,
  FormDefinitionSchema,
  type FormItem,
  resolveText,
} from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon } from '@nexus/icons';
import {
  Badge,
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NativeSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@nexus/ui';
import {
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

import { issuesFor, liveCheck, useLive } from '../effective';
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
} from '../kit';
import {
  findPut,
  type I18n,
  isHiddenObject,
  omit,
  type Op,
  putObject,
  removePut,
  setObjectHidden,
} from '../ops';
import { RuleBuilder, type RuleField } from '../RuleBuilder';
import { FormPreview } from './FormPreview';
import {
  addSection,
  addTab,
  duplicateItem,
  insertItem,
  itemAt,
  type Layout,
  moveItem,
  moveToSection,
  newForm,
  placedFields,
  type Pos,
  removeItem,
  removeSection,
  removeTab,
  type Section,
  stepItem,
  toDefinition,
  updateItem,
  updateSection,
  updateTab,
} from './model';

type Selection =
  | { kind: 'form' }
  | { kind: 'tab'; tab: number }
  | { kind: 'section'; tab: number; section: number }
  | { kind: 'item'; pos: Pos };

const same = (a: Pos, b: Pos) => a.tab === b.tab && a.section === b.section && a.item === b.item;
const posKey = (p: Pos) => `${p.tab}.${p.section}.${p.item}`;
const DRAG_ITEM = 'application/x-nexus-form-item';
const DRAG_NEW = 'application/x-nexus-form-new';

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

export function FormDesigner(props: DesignerProps) {
  const { ctx, ops, canEdit, item, onItem } = props;
  const { t } = useI18n();
  const live = useLive(ctx, ops);
  const base = (ctx.base as unknown as { forms: FormDefinition[] }).forms;
  const rows = objectRows(
    base,
    live.metadata.forms,
    (k) => !!findPut(ops, 'form', k),
    (k) => isHiddenObject(ops, 'form', k),
    (f) => f.entity,
  );
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <DesktopNotice />
      <div className="grid gap-6 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <ObjectList
          title={t('cp.studio.form.title')}
          rows={rows}
          selected={item}
          onSelect={onItem}
          onNew={() => setCreating(true)}
          newLabel={t('cp.studio.form.new')}
          canEdit={canEdit}
        />
        {item ? (
          <FormEditor key={item} {...props} formKey={item} live={live.metadata} />
        ) : (
          <PickHint text={t('cp.studio.form.pickHint')} />
        )}
      </div>
      <NewFormDialog
        key={creating ? 'open' : 'closed'}
        open={creating}
        onOpenChange={setCreating}
        entities={live.metadata.entities}
        taken={rows.map((r) => r.key)}
        onCreate={(form) => {
          setCreating(false);
          props.onSave(putObject(ops, 'form', form));
          onItem(form.key);
        }}
      />
    </div>
  );
}

function NewFormDialog({
  open,
  onOpenChange,
  entities,
  taken,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  entities: readonly EntityDefinition[];
  taken: string[];
  onCreate: (form: Layout & { key: string }) => void;
}) {
  const { t, locale } = useI18n();
  const [entity, setEntity] = useState('');
  const [key, setKey] = useState('');
  const [label, setLabel] = useState<I18n>({ en: '' });
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const submit = () => {
    const e = entities.find((x) => x.key === entity);
    if (!e) return setError(t('cp.studio.form.pickEntity'));
    if (!OBJECT_KEY_RULE.test(key)) return setError(t('cp.studio.kit.keyInvalid'));
    if (taken.includes(key)) return setError(t('cp.studio.kit.keyTaken'));
    if (!label.en.trim()) return setError(t('cp.studio.form.labelRequired'));
    onCreate(newForm(key, e.key, label, e.fields, { en: 'Main', bn: 'মূল' }));
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <DialogHeader>
          <DialogTitle>{t('cp.studio.form.new')}</DialogTitle>
          <DialogDescription>{t('cp.studio.form.newHint')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Prop label={t('cp.studio.kit.entity')}>
            {(pid) => (
              <NativeSelect
                id={pid}
                value={entity}
                onChange={(e) => {
                  setEntity(e.target.value);
                  if (!key) setKey(`${e.target.value.split('.')[1] ?? 'form'}.studio`);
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
          <Prop label={t('cp.studio.kit.key')} hint={t('cp.studio.kit.keyHint')}>
            {(pid) => (
              <Input
                id={pid}
                className="font-mono"
                value={key}
                onChange={(e) => setKey(e.target.value.trim())}
              />
            )}
          </Prop>
          <I18nInputs label={t('cp.studio.kit.label')} value={label} onChange={setLabel} />
          {error ? (
            <p role="alert" id={`${id}-err`} className="text-sm text-danger">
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

function FormEditor({
  ctx,
  ops,
  canEdit,
  advanced,
  saving,
  onSave,
  onItem,
  formKey,
  live,
}: DesignerProps & { formKey: string; live: ReturnType<typeof liveCheck>['metadata'] }) {
  const { t, locale } = useI18n();
  const original = useMemo(
    () => (live.forms.find((f) => f.key === formKey) as Layout | undefined) ?? null,
    // The form as it was when opened (re-opened after each save).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formKey, ops],
  );
  const history = useHistory<Layout | null>(original);
  useEffect(() => history.reset(original), [original]); // eslint-disable-line react-hooks/exhaustive-deps
  const form = history.value;
  const [sel, setSel] = useState<Selection>({ kind: 'form' });
  const [activeTab, setActiveTab] = useState(0);
  const [picked, setPicked] = useState<{ pos: Pos; original: Layout } | null>(null);
  const [announce, setAnnounce] = useState('');
  const focusPos = useRef<Pos | null>(null);
  const setFocusPos = (p: Pos) => {
    focusPos.current = p;
  };
  const canvasRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef<HTMLDivElement>(null);
  const helpId = useId();

  const entity = form ? live.entities.find((e) => e.key === form.entity) : undefined;
  const nextOps = useMemo(
    () => (form ? putObject(ops, 'form', toDefinition(form) as { key: string }) : ops),
    [ops, form],
  );
  const check = useMemo(() => liveCheck(ctx, nextOps), [ctx, nextOps]);
  const opIndex = nextOps.findIndex(
    (o) => o['op'] === 'putForm' && (o['form'] as { key: string }).key === formKey,
  );
  const issues = issuesFor(check.issues, `forms.${formKey}`, opIndex);
  const dirty = JSON.stringify(form) !== JSON.stringify(original);
  const isBase = (ctx.base as unknown as { forms: { key: string }[] }).forms.some(
    (f) => f.key === formKey,
  );
  const hidden = isHiddenObject(ops, 'form', formKey);

  // After a keyboard move, focus follows the moved item.
  useEffect(() => {
    const p = focusPos.current;
    if (!p) return;
    focusPos.current = null;
    canvasRef.current?.querySelector<HTMLElement>(`[data-pos="${posKey(p)}"]`)?.focus();
  }, [form]);

  if (hidden) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t('cp.studio.form.hiddenText')}</p>
        {canEdit ? (
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSave(setObjectHidden(ops, 'form', formKey, false))}
            >
              {t('cp.studio.kit.unhide')}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  if (!form || !entity) return <PickHint text={t('cp.studio.form.pickHint')} />;

  const tabIndex = Math.min(activeTab, form.layout.tabs.length - 1);
  const tab = form.layout.tabs[tabIndex]!;
  const placed = placedFields(form);
  const fieldOf = (key: string) => entity.fields.find((f) => f.key === key);
  const label = (it: FormItem): string => {
    if ('field' in it)
      return fieldOf(it.field) ? resolveText(fieldOf(it.field)!.label, locale) : it.field;
    if ('childTable' in it)
      return `${fieldOf(it.childTable) ? resolveText(fieldOf(it.childTable)!.label, locale) : it.childTable} · ${t('cp.studio.form.childTable')}`;
    if ('component' in it) return `${it.component} · ${t('cp.studio.form.component')}`;
    return `${resolveText(it.html, locale).slice(0, 40) || '…'} · ${t('cp.studio.form.note')}`;
  };
  const where = (p: Pos) => {
    const s = form.layout.tabs[p.tab]!.sections[p.section]!;
    return t('cp.studio.form.position', {
      tab: resolveText(form.layout.tabs[p.tab]!.label, locale),
      section: s.label ? resolveText(s.label, locale) : s.key,
      n: p.item + 1,
      of: s.items.length,
    });
  };
  const target = (): { tab: number; section: number } => {
    if (sel.kind === 'section') return { tab: sel.tab, section: sel.section };
    if (sel.kind === 'item') return { tab: sel.pos.tab, section: sel.pos.section };
    return { tab: tabIndex, section: Math.max(0, tab.sections.length - 1) };
  };
  const place = (it: FormItem, at?: Pos) => {
    if (!canEdit) return;
    let f = form;
    let p = at;
    if (!p) {
      let tg = target();
      if (!f.layout.tabs[tg.tab]!.sections.length) {
        f = addSection(f, tg.tab);
        tg = { tab: tg.tab, section: 0 };
      }
      p = { ...tg, item: f.layout.tabs[tg.tab]!.sections[tg.section]!.items.length };
    }
    history.set(insertItem(f, p, it));
    setActiveTab(p.tab);
    setSel({ kind: 'item', pos: p });
    setAnnounce(t('cp.studio.form.added', { name: label(it) }));
  };

  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>, p: Pos) => {
    if (!canEdit) return;
    const it = itemAt(form, p);
    if (!it) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (picked && same(picked.pos, p)) {
        setPicked(null);
        setAnnounce(t('cp.studio.form.dropped', { name: label(it), where: where(p) }));
      } else {
        setPicked({ pos: p, original: form });
        setSel({ kind: 'item', pos: p });
        setAnnounce(t('cp.studio.form.pickedUp', { name: label(it), where: where(p) }));
      }
      return;
    }
    if (e.key === 'Escape' && picked) {
      e.preventDefault();
      history.set(picked.original);
      setFocusPos(picked.pos);
      setAnnounce(t('cp.studio.form.cancelled', { name: label(it) }));
      setPicked(null);
      return;
    }
    if (picked && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
      const moved = stepItem(form, p, dir);
      if (!moved) return;
      history.set(moved.form);
      setPicked({ ...picked, pos: moved.at });
      setActiveTab(moved.at.tab);
      setSel({ kind: 'item', pos: moved.at });
      setFocusPos(moved.at);
      const s = moved.form.layout.tabs[moved.at.tab]!.sections[moved.at.section]!;
      setAnnounce(
        t('cp.studio.form.position', {
          tab: resolveText(moved.form.layout.tabs[moved.at.tab]!.label, locale),
          section: s.label ? resolveText(s.label, locale) : s.key,
          n: moved.at.item + 1,
          of: s.items.length,
        }),
      );
    }
  };

  const dropOn = (e: DragEvent, at: Pos) => {
    e.preventDefault();
    if (!canEdit) return;
    const raw = e.dataTransfer.getData(DRAG_ITEM);
    if (raw) {
      const from = JSON.parse(raw) as Pos;
      const moved = moveItem(form, from, at);
      history.set(moved.form);
      setSel({ kind: 'item', pos: moved.at });
      return;
    }
    const fresh = e.dataTransfer.getData(DRAG_NEW);
    if (fresh) place(JSON.parse(fresh) as FormItem, at);
  };

  const save = () => {
    const def = toDefinition(form);
    onSave(putObject(ops, 'form', def));
  };

  const ruleFields: RuleField[] = entity.fields
    .filter((f) => !['table', 'json', 'richtext', 'files', 'signature', 'geo'].includes(f.type))
    .map((f) => ({ key: f.key, type: f.type, label: f.label, options: f.options }));
  const childTables = entity.fields.filter((f) => f.type === 'table' && !placed.has(f.key));
  const components = ctx.codeRefs.components.filter((c) => !c.entity || c.entity === entity.key);
  const unplaced = entity.fields.filter((f) => f.type !== 'table' && !placed.has(f.key));
  const parsed = FormDefinitionSchema.safeParse(toDefinition(form));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DesignerBar
        title={form.label ? resolveText(form.label, locale) : form.key}
        subtitle={
          <span className="font-mono">
            {form.key} · {entity.key}
          </span>
        }
        issues={issues}
        dirty={dirty}
        saving={saving}
        canEdit={canEdit}
        onSave={save}
        history={history}
      >
        {canEdit ? (
          isBase ? (
            <>
              {findPut(ops, 'form', formKey) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onSave(removePut(ops, 'form', formKey))}
                >
                  {t('cp.studio.kit.restoreBase')}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onSave(setObjectHidden(ops, 'form', formKey, true))}
              >
                {t('cp.studio.kit.hide')}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onSave(removePut(ops, 'form', formKey));
                onItem(null);
              }}
            >
              {t('cp.studio.kit.remove')}
            </Button>
          )
        ) : null}
      </DesignerBar>
      <p id={helpId} className="sr-only">
        {t('cp.studio.form.dndHelp')}
      </p>
      <p aria-live="assertive" className="sr-only" data-testid="dnd-live">
        {announce}
      </p>
      <Tabs defaultValue="design">
        <TabsList>
          <TabsTrigger value="design">{t('cp.studio.form.design')}</TabsTrigger>
          <TabsTrigger value="preview">{t('cp.studio.form.preview')}</TabsTrigger>
        </TabsList>
        <TabsContent value="design" className="pt-3">
          <div className="grid gap-4 xl:grid-cols-[14rem_minmax(0,1fr)_20rem]">
            {/* ---------------------------------------------------------------- palette */}
            <aside aria-label={t('cp.studio.form.palette')} className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold">{t('cp.studio.form.fields')}</h3>
              {unplaced.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('cp.studio.form.allPlaced')}</p>
              ) : (
                <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
                  {unplaced.map((f) => (
                    <li key={f.key}>
                      <button
                        type="button"
                        draggable={canEdit}
                        disabled={!canEdit}
                        onDragStart={(e) =>
                          e.dataTransfer.setData(DRAG_NEW, JSON.stringify({ field: f.key }))
                        }
                        onClick={() => place({ field: f.key })}
                        aria-label={t('cp.studio.form.addFieldNamed', {
                          name: resolveText(f.label, locale),
                        })}
                        className="flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="truncate">{resolveText(f.label, locale)}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {t(`cp.studio.types.${f.type}`)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="text-sm font-semibold">{t('cp.studio.form.layoutPieces')}</h3>
              <div className="flex flex-col gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canEdit}
                  onClick={() =>
                    history.set(addSection(form, tabIndex, { en: 'New section', bn: 'নতুন অংশ' }))
                  }
                >
                  <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.form.section')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canEdit}
                  onClick={() => {
                    history.set(addTab(form, { en: 'New tab', bn: 'নতুন ট্যাব' }));
                    setActiveTab(form.layout.tabs.length);
                  }}
                >
                  <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.form.tab')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canEdit}
                  onClick={() => place({ html: { en: 'Note', bn: 'নোট' } })}
                >
                  <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.form.note')}
                </Button>
                {childTables.map((f) => {
                  const child = live.entities.find((e) => e.key === f.table?.entity);
                  const columns = (child?.fields ?? [])
                    .filter((c) => c.key !== f.table?.parentField && c.type !== 'table')
                    .slice(0, 4)
                    .map((c) => c.key);
                  return (
                    <Button
                      key={f.key}
                      size="sm"
                      variant="outline"
                      disabled={!canEdit || !columns.length}
                      onClick={() => place({ childTable: f.key, columns, editable: true })}
                    >
                      <PlusIcon aria-hidden className="size-4" /> {resolveText(f.label, locale)}
                    </Button>
                  );
                })}
              </div>
              <h3 className="text-sm font-semibold">{t('cp.studio.form.components')}</h3>
              {components.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('cp.studio.form.noComponents')}</p>
              ) : (
                components.map((c) => (
                  <Button
                    key={c.key}
                    size="sm"
                    variant="outline"
                    disabled={!canEdit}
                    onClick={() => place({ component: c.key })}
                  >
                    <PlusIcon aria-hidden className="size-4" /> {resolveText(c.label, locale)}
                  </Button>
                ))
              )}
            </aside>

            {/* ---------------------------------------------------------------- canvas */}
            <div
              ref={canvasRef}
              className="flex min-w-0 flex-col gap-3"
              aria-label={t('cp.studio.form.canvas')}
              role="region"
            >
              <div
                className="flex flex-wrap items-center gap-1 border-b pb-2"
                role="group"
                aria-label={t('cp.studio.form.tabs')}
              >
                {form.layout.tabs.map((tb, ti) => (
                  <Button
                    key={tb.key}
                    size="sm"
                    variant={ti === tabIndex ? 'secondary' : 'ghost'}
                    aria-pressed={ti === tabIndex}
                    onClick={() => {
                      setActiveTab(ti);
                      setSel({ kind: 'tab', tab: ti });
                    }}
                  >
                    {resolveText(tb.label, locale)}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant="ghost"
                  className="ms-auto"
                  onClick={() => setSel({ kind: 'form' })}
                >
                  {t('cp.studio.form.formProps')}
                </Button>
              </div>
              {tab.sections.map((section, si) => (
                <section
                  key={section.key}
                  aria-label={section.label ? resolveText(section.label, locale) : section.key}
                  className={cn(
                    'flex flex-col gap-2 rounded-card border p-3',
                    sel.kind === 'section' &&
                      sel.tab === tabIndex &&
                      sel.section === si &&
                      'ring-2 ring-ring/40',
                  )}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) =>
                    dropOn(e, { tab: tabIndex, section: si, item: section.items.length })
                  }
                >
                  <button
                    type="button"
                    className="flex items-center justify-between text-start text-sm font-semibold"
                    onClick={() => setSel({ kind: 'section', tab: tabIndex, section: si })}
                  >
                    <span>{section.label ? resolveText(section.label, locale) : section.key}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {t('cp.studio.form.columnsN', { n: section.columns })}
                      {section.visibleIf ? ` · ${t('cp.studio.form.conditional')}` : ''}
                    </span>
                  </button>
                  {section.items.length === 0 ? (
                    <p className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">
                      {t('cp.studio.form.emptySection')}
                    </p>
                  ) : (
                    <ul
                      className="grid gap-2"
                      style={{ gridTemplateColumns: `repeat(${section.columns}, minmax(0, 1fr))` }}
                    >
                      {(section.items as FormItem[]).map((it, ii) => {
                        const p = { tab: tabIndex, section: si, item: ii };
                        const isPicked = picked && same(picked.pos, p);
                        const span =
                          'colSpan' in it && it.colSpan
                            ? Math.min(it.colSpan, section.columns)
                            : 'childTable' in it || 'html' in it
                              ? section.columns
                              : 1;
                        const rules =
                          'field' in it &&
                          it.overrides &&
                          (typeof it.overrides.hidden === 'object' ||
                            typeof it.overrides.required === 'object');
                        return (
                          <li
                            key={`${posKey(p)}-${'field' in it ? it.field : ''}`}
                            style={{ gridColumn: `span ${span} / span ${span}` }}
                            draggable={canEdit}
                            onDragStart={(e) =>
                              e.dataTransfer.setData(DRAG_ITEM, JSON.stringify(p))
                            }
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.stopPropagation();
                              dropOn(e, p);
                            }}
                            className={cn(
                              'flex items-center gap-1 rounded-md border bg-background',
                              sel.kind === 'item' && same(sel.pos, p) && 'border-ring',
                              isPicked && 'ring-2 ring-primary',
                            )}
                          >
                            <span aria-hidden className="cursor-grab px-1 text-muted-foreground">
                              ⠿
                            </span>
                            <button
                              type="button"
                              data-pos={posKey(p)}
                              aria-describedby={helpId}
                              aria-pressed={isPicked ? true : undefined}
                              onClick={() => setSel({ kind: 'item', pos: p })}
                              onKeyDown={(e) => onItemKey(e, p)}
                              className="min-w-0 flex-1 truncate py-1.5 text-start text-sm focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              {label(it)}
                              {'field' in it && fieldOf(it.field)?.required === true ? ' *' : ''}
                              {rules ? (
                                <Badge variant="outline" className="ms-2">
                                  {t('cp.studio.form.rule')}
                                </Badge>
                              ) : null}
                            </button>
                            <ItemMenu
                              name={label(it)}
                              canEdit={canEdit}
                              sections={form.layout.tabs.flatMap((tb, ti) =>
                                tb.sections.map((s, sj) => ({
                                  tab: ti,
                                  section: sj,
                                  label: `${resolveText(tb.label, locale)} › ${s.label ? resolveText(s.label, locale) : s.key}`,
                                })),
                              )}
                              canDuplicate={!('field' in it) && !('childTable' in it)}
                              onMove={(ti, sj) => {
                                const moved = moveToSection(form, p, ti, sj);
                                history.set(moved.form);
                                setActiveTab(moved.at.tab);
                                setSel({ kind: 'item', pos: moved.at });
                                setAnnounce(where(moved.at));
                              }}
                              onDuplicate={() => {
                                const d = duplicateItem(form, p);
                                if (d) history.set(d);
                              }}
                              onRules={() => {
                                setSel({ kind: 'item', pos: p });
                                setTimeout(
                                  () =>
                                    propsRef.current
                                      ?.querySelector<HTMLElement>(
                                        '[data-rules] select, [data-rules] button',
                                      )
                                      ?.focus(),
                                  0,
                                );
                              }}
                              onRemove={() => {
                                history.set(removeItem(form, p));
                                setSel({ kind: 'section', tab: p.tab, section: p.section });
                                setAnnounce(t('cp.studio.form.removed', { name: label(it) }));
                              }}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ))}
              <p className="text-xs text-muted-foreground">{t('cp.studio.form.emptyDropped')}</p>
            </div>

            {/* ---------------------------------------------------------------- properties */}
            <aside
              ref={propsRef}
              aria-label={t('cp.studio.form.properties')}
              className="flex flex-col gap-3"
            >
              <h3 className="text-sm font-semibold">{t('cp.studio.form.properties')}</h3>
              <Properties
                form={form}
                sel={sel}
                entity={entity}
                ruleFields={ruleFields}
                advanced={advanced}
                canEdit={canEdit}
                childEntity={(key) => live.entities.find((e) => e.key === key)}
                onChange={(f) => history.set(f)}
                onSelect={setSel}
              />
              <h3 className="mt-2 text-sm font-semibold">{t('cp.studio.kit.problems')}</h3>
              <Problems issues={issues} />
            </aside>
          </div>
        </TabsContent>
        <TabsContent value="preview" className="pt-3">
          {parsed.success ? (
            <FormPreview
              entity={entity}
              form={parsed.data}
              childDefs={Object.fromEntries(
                entity.fields
                  .filter((f) => f.table)
                  .map((f) => [f.key, live.entities.find((e) => e.key === f.table!.entity)])
                  .filter((x): x is [string, EntityDefinition] => !!x[1]),
              )}
            />
          ) : (
            <Problems issues={issues} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ItemMenu({
  name,
  canEdit,
  sections,
  canDuplicate,
  onMove,
  onDuplicate,
  onRules,
  onRemove,
}: {
  name: string;
  canEdit: boolean;
  sections: { tab: number; section: number; label: string }[];
  canDuplicate: boolean;
  onMove: (tab: number, section: number) => void;
  onDuplicate: () => void;
  onRules: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const run = (fn: () => void) => () => {
    setOpen(false);
    setMoving(false);
    fn();
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setMoving(false);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label={t('cp.studio.form.itemMenu', { name })}
          disabled={!canEdit}
        >
          ⋯
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-1">
        {moving ? (
          <div role="menu" aria-label={t('cp.studio.form.moveTo')} className="flex flex-col">
            {sections.map((s) => (
              <button
                key={`${s.tab}.${s.section}`}
                role="menuitem"
                type="button"
                className="rounded px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                onClick={run(() => onMove(s.tab, s.section))}
              >
                {s.label}
              </button>
            ))}
          </div>
        ) : (
          <div
            role="menu"
            aria-label={t('cp.studio.form.itemMenu', { name })}
            className="flex flex-col"
          >
            <button
              role="menuitem"
              type="button"
              className="rounded px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setMoving(true)}
            >
              {t('cp.studio.form.moveTo')}
            </button>
            <button
              role="menuitem"
              type="button"
              disabled={!canDuplicate}
              className="rounded px-2 py-1.5 text-start text-sm hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
              onClick={run(onDuplicate)}
            >
              {t('cp.studio.form.duplicate')}
            </button>
            <button
              role="menuitem"
              type="button"
              className="rounded px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              onClick={run(onRules)}
            >
              {t('cp.studio.form.rules')}
            </button>
            <button
              role="menuitem"
              type="button"
              className="rounded px-2 py-1.5 text-start text-sm text-danger hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              onClick={run(onRemove)}
            >
              {t('cp.studio.kit.removeItem')}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Required/hidden/read-only: inherit from the field, always, never, or a rule. */
function FlagEditor({
  label,
  value,
  onChange,
  ruleFields,
  advanced,
  disabled,
}: {
  label: string;
  value: unknown;
  onChange: (v: boolean | Record<string, unknown> | undefined) => void;
  ruleFields: RuleField[];
  advanced: boolean;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const mode =
    value === undefined ? 'inherit' : value === true ? 'yes' : value === false ? 'no' : 'when';
  return (
    <div className="flex flex-col gap-1.5" data-rules>
      <Prop label={label}>
        {(id) => (
          <NativeSelect
            id={id}
            disabled={disabled}
            value={mode}
            onChange={(e) => {
              const m = e.target.value;
              onChange(
                m === 'inherit'
                  ? undefined
                  : m === 'yes'
                    ? true
                    : m === 'no'
                      ? false
                      : { '==': [{ var: ruleFields[0]?.key ?? 'id' }, ''] },
              );
            }}
          >
            <option value="inherit">{t('cp.studio.form.flag.inherit')}</option>
            <option value="yes">{t('cp.studio.form.flag.yes')}</option>
            <option value="no">{t('cp.studio.form.flag.no')}</option>
            <option value="when">{t('cp.studio.form.flag.when')}</option>
          </NativeSelect>
        )}
      </Prop>
      {mode === 'when' ? (
        <RuleBuilder
          label={t('cp.studio.form.whenRule', { what: label })}
          fields={ruleFields}
          value={value}
          onChange={(v) => onChange(v ?? undefined)}
          advanced={advanced}
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}

function Properties({
  form,
  sel,
  entity,
  ruleFields,
  advanced,
  canEdit,
  childEntity,
  onChange,
  onSelect,
}: {
  form: Layout;
  sel: Selection;
  entity: EntityDefinition;
  ruleFields: RuleField[];
  advanced: boolean;
  canEdit: boolean;
  childEntity: (key: string) => EntityDefinition | undefined;
  onChange: (f: Layout) => void;
  onSelect: (s: Selection) => void;
}) {
  const { t, locale } = useI18n();
  const disabled = !canEdit;
  if (sel.kind === 'form') {
    return (
      <div className="flex flex-col gap-3">
        <I18nInputs
          label={t('cp.studio.kit.label')}
          value={form.label}
          onChange={(label) => onChange({ ...form, label })}
          disabled={disabled}
        />
        <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
          <legend className="mb-1 text-sm font-medium">{t('cp.studio.form.mode')}</legend>
          {(['create', 'edit', 'view'] as const).map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={form.mode.includes(m)}
                onCheckedChange={(c) => {
                  const modes = c ? [...form.mode, m] : form.mode.filter((x) => x !== m);
                  if (modes.length)
                    onChange({
                      ...form,
                      mode: (['create', 'edit', 'view'] as const).filter((x) => modes.includes(x)),
                    });
                }}
              />
              {t(`cp.studio.form.modes.${m}`)}
            </label>
          ))}
        </fieldset>
        <Prop label={t('cp.studio.kit.permission')} hint={t('cp.studio.form.permissionHint')}>
          {(id) => (
            <Input
              id={id}
              className="font-mono"
              disabled={disabled}
              value={form.permission ?? ''}
              placeholder={`form.${form.key}`}
              onChange={(e) => {
                const v = e.target.value.trim();
                const rest = omit(form, 'permission');
                onChange(v ? { ...rest, permission: v } : rest);
              }}
            />
          )}
        </Prop>
        <RuleBuilder
          label={t('cp.studio.form.when')}
          fields={ruleFields}
          value={form.when}
          advanced={advanced}
          disabled={disabled}
          onChange={(when) => {
            const rest = omit(form, 'when');
            onChange(when ? { ...rest, when } : rest);
          }}
        />
      </div>
    );
  }
  if (sel.kind === 'tab') {
    const tab = form.layout.tabs[sel.tab];
    if (!tab) return null;
    return (
      <div className="flex flex-col gap-3">
        <I18nInputs
          label={t('cp.studio.form.tabLabel')}
          value={tab.label}
          onChange={(label) => onChange(updateTab(form, sel.tab, (x) => ({ ...x, label })))}
          disabled={disabled}
        />
        <RuleBuilder
          label={t('cp.studio.form.visibleIf')}
          fields={ruleFields}
          value={tab.visibleIf}
          advanced={advanced}
          disabled={disabled}
          onChange={(v) =>
            onChange(
              updateTab(form, sel.tab, (x) => {
                const rest = omit(x, 'visibleIf');
                return v ? { ...rest, visibleIf: v } : rest;
              }),
            )
          }
        />
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || form.layout.tabs.length <= 1}
          onClick={() => {
            onChange(removeTab(form, sel.tab));
            onSelect({ kind: 'form' });
          }}
        >
          {t('cp.studio.form.removeTab')}
        </Button>
      </div>
    );
  }
  if (sel.kind === 'section') {
    const section = form.layout.tabs[sel.tab]?.sections[sel.section];
    if (!section) return null;
    const set = (fn: (s: Section) => Section) =>
      onChange(updateSection(form, sel.tab, sel.section, fn));
    return (
      <div className="flex flex-col gap-3">
        <I18nInputs
          label={t('cp.studio.form.sectionLabel')}
          value={section.label}
          required={false}
          onChange={(label) =>
            set((s) => {
              const r = omit(s, 'label');
              return label.en ? { ...r, label } : r;
            })
          }
          disabled={disabled}
        />
        <Prop label={t('cp.studio.form.columns')}>
          {(id) => (
            <NativeSelect
              id={id}
              disabled={disabled}
              value={section.columns}
              onChange={(e) =>
                set((s) => ({ ...s, columns: Number(e.target.value) as 1 | 2 | 3 | 4 }))
              }
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
          )}
        </Prop>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            disabled={disabled}
            checked={section.collapsible === true}
            onCheckedChange={(c) => set((s) => ({ ...s, collapsible: c === true }))}
          />
          {t('cp.studio.form.collapsible')}
        </label>
        <RuleBuilder
          label={t('cp.studio.form.visibleIf')}
          fields={ruleFields}
          value={section.visibleIf}
          advanced={advanced}
          disabled={disabled}
          onChange={(v) =>
            set((s) => {
              const rest = omit(s, 'visibleIf');
              return v ? { ...rest, visibleIf: v } : rest;
            })
          }
        />
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            onChange(removeSection(form, sel.tab, sel.section));
            onSelect({ kind: 'tab', tab: sel.tab });
          }}
        >
          {t('cp.studio.form.removeSection')}
        </Button>
      </div>
    );
  }
  const it = itemAt(form, sel.pos);
  if (!it) return null;
  const section = form.layout.tabs[sel.pos.tab]!.sections[sel.pos.section]!;
  const set = (fn: (i: FormItem) => FormItem) => onChange(updateItem(form, sel.pos, fn));
  if ('html' in it) {
    return (
      <div className="flex flex-col gap-3">
        <Prop label={t('cp.studio.form.noteEn')}>
          {(id) => (
            <Textarea
              id={id}
              disabled={disabled}
              value={it.html.en}
              onChange={(e) => set(() => ({ html: { ...it.html, en: e.target.value } }))}
            />
          )}
        </Prop>
        <Prop label={t('cp.studio.form.noteBn')}>
          {(id) => (
            <Textarea
              id={id}
              lang="bn"
              disabled={disabled}
              value={it.html.bn ?? ''}
              onChange={(e) =>
                set(() => ({
                  html: e.target.value ? { ...it.html, bn: e.target.value } : { en: it.html.en },
                }))
              }
            />
          )}
        </Prop>
      </div>
    );
  }
  if ('childTable' in it) {
    const tf = entity.fields.find((f) => f.key === it.childTable);
    const child = tf?.table ? childEntity(tf.table.entity) : undefined;
    return (
      <div className="flex flex-col gap-3">
        <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
          <legend className="mb-1 text-sm font-medium">{t('cp.studio.form.tableColumns')}</legend>
          {(child?.fields ?? [])
            .filter((f) => f.key !== tf?.table?.parentField && f.type !== 'table')
            .map((f) => (
              <label key={f.key} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={it.columns.includes(f.key)}
                  onCheckedChange={(c) => {
                    const columns = c
                      ? [...it.columns, f.key]
                      : it.columns.filter((x) => x !== f.key);
                    if (columns.length) set(() => ({ ...it, columns }));
                  }}
                />
                {resolveText(f.label, locale)}
              </label>
            ))}
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            disabled={disabled}
            checked={it.editable}
            onCheckedChange={(c) => set(() => ({ ...it, editable: c === true }))}
          />
          {t('cp.studio.form.editableRows')}
        </label>
      </div>
    );
  }
  const colSpan = (
    <Prop label={t('cp.studio.form.colSpan')}>
      {(id) => (
        <NativeSelect
          id={id}
          disabled={disabled}
          value={'colSpan' in it ? (it.colSpan ?? 1) : 1}
          onChange={(e) => set((x) => ({ ...x, colSpan: Number(e.target.value) }))}
        >
          {Array.from({ length: section.columns }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
      )}
    </Prop>
  );
  if ('component' in it) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-mono text-sm">{it.component}</p>
        {colSpan}
      </div>
    );
  }
  const field: FieldDefinition | undefined = entity.fields.find((f) => f.key === it.field);
  const ov = it.overrides ?? {};
  const setOv = (patch: Record<string, unknown>) =>
    set(() => {
      const next = Object.fromEntries(
        Object.entries({ ...ov, ...patch }).filter(([, v]) => v !== undefined),
      );
      const rest = omit(it, 'overrides');
      return Object.keys(next).length ? { ...rest, overrides: next } : rest;
    });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        <span className="font-medium">{field ? resolveText(field.label, locale) : it.field}</span>{' '}
        <span className="font-mono text-xs text-muted-foreground">{it.field}</span>
      </p>
      {colSpan}
      <I18nInputs
        label={t('cp.studio.form.labelOverride')}
        value={ov.label}
        required={false}
        onChange={(label) => setOv({ label: label.en ? label : undefined })}
        disabled={disabled}
      />
      <I18nInputs
        label={t('cp.studio.form.help')}
        value={ov.help}
        required={false}
        onChange={(help) => setOv({ help: help.en ? help : undefined })}
        disabled={disabled}
      />
      <FlagEditor
        label={t('cp.studio.form.required')}
        value={ov.required}
        onChange={(v) => setOv({ required: v })}
        ruleFields={ruleFields}
        advanced={advanced}
        disabled={disabled}
      />
      <FlagEditor
        label={t('cp.studio.form.hidden')}
        value={ov.hidden}
        onChange={(v) => setOv({ hidden: v })}
        ruleFields={ruleFields}
        advanced={advanced}
        disabled={disabled}
      />
      <FlagEditor
        label={t('cp.studio.form.readOnly')}
        value={ov.readOnly}
        onChange={(v) => setOv({ readOnly: v })}
        ruleFields={ruleFields}
        advanced={advanced}
        disabled={disabled}
      />
    </div>
  );
}
