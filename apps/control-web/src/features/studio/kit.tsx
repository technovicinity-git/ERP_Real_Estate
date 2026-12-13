'use client';
// Shared pieces of the Studio designers (P3-09..P3-11, docs/14 §4): bilingual label inputs, the
// object list (base / changed / new / hidden), the problems panel, the designer header (valid
// badge, Save with Ctrl+S, undo/redo with Ctrl+Z / Ctrl+Shift+Z) and the "desktop tool" notice.
import type { StudioIssue } from '@nexus/control-contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, SearchIcon } from '@nexus/icons';
import { Badge, Button, cn, EmptyState, InlineAlert, Input } from '@nexus/ui';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import type { I18n } from './ops';

/** Two inputs (English required, Bangla optional) for an I18nText. */
export function I18nInputs({
  label,
  value,
  onChange,
  required = true,
  disabled,
}: {
  label: string;
  value: I18n | undefined;
  onChange: (v: I18n) => void;
  required?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const v = value ?? { en: '' };
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <label htmlFor={`${id}-en`} className="text-xs text-muted-foreground">
        {t('cp.studio.kit.english')}
        {required ? ' *' : ''}
      </label>
      <Input
        id={`${id}-en`}
        value={v.en}
        aria-required={required}
        onChange={(e) => onChange(clean({ ...v, en: e.target.value }))}
      />
      <label htmlFor={`${id}-bn`} className="text-xs text-muted-foreground">
        {t('cp.studio.kit.bangla')}
      </label>
      <Input
        id={`${id}-bn`}
        lang="bn"
        value={v.bn ?? ''}
        onChange={(e) => onChange(clean({ ...v, bn: e.target.value }))}
      />
    </fieldset>
  );
}

const clean = (v: I18n): I18n => (v.bn ? { en: v.en, bn: v.bn } : { en: v.en });

/** A labelled control in a property panel. */
export function Prop({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export type ObjectState = 'base' | 'changed' | 'new' | 'hidden';

export interface ObjectRow {
  key: string;
  label: I18n | undefined;
  state: ObjectState;
  /** Second line (entity, category…). */
  meta?: string;
}

/** Searchable list of the objects of one kind, with their draft state. */
export function ObjectList({
  title,
  rows,
  selected,
  onSelect,
  onNew,
  newLabel,
  canEdit,
}: {
  title: string;
  rows: ObjectRow[];
  selected: string | null;
  onSelect: (key: string) => void;
  onNew?: () => void;
  newLabel?: string;
  canEdit: boolean;
}) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const id = useId();
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle
      ? rows.filter(
          (r) =>
            r.key.includes(needle) ||
            (r.label ? resolveText(r.label, locale).toLowerCase().includes(needle) : false),
        )
      : rows;
  }, [rows, q, locale]);
  return (
    <section aria-labelledby={`${id}-h`} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-h`} className="text-base font-semibold">
          {title}
        </h2>
        {onNew && canEdit ? (
          <Button type="button" size="sm" variant="outline" onClick={onNew}>
            <PlusIcon aria-hidden className="size-4" />
            {newLabel ?? t('cp.studio.kit.new')}
          </Button>
        ) : null}
      </div>
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute start-2 top-2.5 size-4 text-muted-foreground"
        />
        <Input
          aria-label={t('cp.studio.kit.search')}
          placeholder={t('cp.studio.kit.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="ps-8"
        />
      </div>
      {shown.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{t('cp.studio.kit.nothing')}</p>
      ) : (
        <ul className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto" aria-label={title}>
          {shown.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                aria-current={selected === r.key ? 'true' : undefined}
                onClick={() => onSelect(r.key)}
                className={cn(
                  'flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring',
                  selected === r.key && 'bg-muted font-medium',
                )}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{r.label ? resolveText(r.label, locale) : r.key}</span>
                  {r.state !== 'base' ? (
                    <Badge
                      variant={r.state === 'hidden' ? 'outline' : 'secondary'}
                      className="shrink-0"
                    >
                      {t(`cp.studio.kit.state.${r.state}`)}
                    </Badge>
                  ) : null}
                </span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {r.meta ? `${r.key} · ${r.meta}` : r.key}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Rows for an ObjectList from base + effective objects and the draft's put/hide state. */
export function objectRows<T extends { key: string; label?: I18n | undefined }>(
  base: readonly T[],
  effective: readonly T[],
  isPut: (key: string) => boolean,
  isHidden: (key: string) => boolean,
  meta?: (o: T) => string,
): ObjectRow[] {
  const baseKeys = new Set(base.map((b) => b.key));
  const rows = new Map<string, ObjectRow>();
  for (const o of [...effective, ...base]) {
    if (rows.has(o.key)) continue;
    const state: ObjectState = isHidden(o.key)
      ? 'hidden'
      : !baseKeys.has(o.key)
        ? 'new'
        : isPut(o.key)
          ? 'changed'
          : 'base';
    rows.set(o.key, { key: o.key, label: o.label, state, ...(meta ? { meta: meta(o) } : {}) });
  }
  return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Errors and warnings of the object being edited. */
export function Problems({ issues }: { issues: readonly StudioIssue[] }) {
  const { t } = useI18n();
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  return (
    <section
      aria-live="polite"
      aria-label={t('cp.studio.kit.problems')}
      className="flex flex-col gap-2"
    >
      {issues.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('cp.studio.kit.noProblems')}</p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {t('cp.studio.kit.problemCount', { errors: errors.length, warnings: warnings.length })}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {[...errors, ...warnings].slice(0, 50).map((i, n) => (
              <li key={`${i.path}-${n}`} className="flex gap-2">
                <Badge
                  variant={i.level === 'error' ? 'destructive' : 'outline'}
                  className="shrink-0"
                >
                  {i.level === 'error' ? t('cp.studio.kit.error') : t('cp.studio.kit.warning')}
                </Badge>
                <span>
                  {i.message}{' '}
                  <span className="font-mono text-xs text-muted-foreground">{i.path}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** "● Valid" / "3 errors" badge. */
export function ValidBadge({ issues }: { issues: readonly StudioIssue[] }) {
  const { t } = useI18n();
  const errors = issues.filter((i) => i.level === 'error').length;
  return errors ? (
    <Badge variant="destructive">{t('cp.studio.kit.errorsBadge', { count: errors })}</Badge>
  ) : (
    <Badge variant="secondary">{t('cp.studio.kit.validBadge')}</Badge>
  );
}

/** Undo/redo history of one working copy (structural sharing; capped). */
export function useHistory<T>(initial: T) {
  const [state, setState] = useState({ past: [] as T[], present: initial, future: [] as T[] });
  const set = useCallback((next: T | ((prev: T) => T)) => {
    setState((s) => {
      const value = typeof next === 'function' ? (next as (p: T) => T)(s.present) : next;
      if (value === s.present) return s;
      return { past: [...s.past.slice(-99), s.present], present: value, future: [] };
    });
  }, []);
  const undo = useCallback(
    () =>
      setState((s) =>
        s.past.length
          ? {
              past: s.past.slice(0, -1),
              present: s.past[s.past.length - 1]!,
              future: [s.present, ...s.future],
            }
          : s,
      ),
    [],
  );
  const redo = useCallback(
    () =>
      setState((s) =>
        s.future.length
          ? { past: [...s.past, s.present], present: s.future[0]!, future: s.future.slice(1) }
          : s,
      ),
    [],
  );
  const reset = useCallback((value: T) => setState({ past: [], present: value, future: [] }), []);
  return {
    value: state.present,
    set,
    undo,
    redo,
    reset,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}

/** Header of a designer: title, validity, undo/redo, save. Ctrl+S saves, Ctrl+Z / Ctrl+Shift+Z. */
export function DesignerBar({
  title,
  subtitle,
  issues,
  dirty,
  saving,
  canEdit,
  onSave,
  history,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  issues: readonly StudioIssue[];
  dirty: boolean;
  saving: boolean;
  canEdit: boolean;
  onSave: () => void;
  history?: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const latest = useRef({ onSave, history, dirty, canEdit, saving });
  useEffect(() => {
    latest.current = { onSave, history, dirty, canEdit, saving };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      const l = latest.current;
      if (k === 's') {
        e.preventDefault();
        if (l.canEdit && l.dirty && !l.saving) l.onSave();
        return;
      }
      // Leave Ctrl+Z to text fields and the code editor.
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"], .cm-editor')) return;
      if (k === 'z' && l.history) {
        e.preventDefault();
        if (e.shiftKey) l.history.redo();
        else l.history.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
      <div className="flex min-w-0 flex-col">
        <h2 className="truncate text-lg font-semibold">{title}</h2>
        {subtitle ? <div className="text-sm text-muted-foreground">{subtitle}</div> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ValidBadge issues={issues} />
        {children}
        {history ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!history.canUndo}
              onClick={history.undo}
            >
              {t('cp.studio.kit.undo')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!history.canRedo}
              onClick={history.redo}
            >
              {t('cp.studio.kit.redo')}
            </Button>
          </>
        ) : null}
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            disabled={!dirty || saving}
            onClick={onSave}
            aria-keyshortcuts="Control+S"
          >
            {saving
              ? t('cp.saving')
              : dirty
                ? t('cp.studio.kit.saveDraft')
                : t('cp.studio.kit.savedDraft')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Desktop tools: below 1280 px show a notice; the content stays reachable (read-only view). */
export function DesktopNotice() {
  const { t } = useI18n();
  return (
    <div className="xl:hidden">
      <InlineAlert tone="info">
        <strong>{t('cp.studio.kit.desktopTitle')}</strong> {t('cp.studio.kit.desktopText')}
      </InlineAlert>
    </div>
  );
}

/** Pick-an-object empty state. */
export function PickHint({ text }: { text: string }) {
  const { t } = useI18n();
  return <EmptyState title={t('cp.studio.kit.pickTitle')} description={text} />;
}

/** `^[a-z][a-z0-9_]*$` (and dotted for object keys). */
export const KEY_RULE = /^[a-z][a-z0-9_]*$/;
export const OBJECT_KEY_RULE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

/**
 * A list whose rows can be reordered with the keyboard (handle: Space picks up, arrows move,
 * Space drops, Escape cancels) or by dragging — the form designer's pattern, for columns, menu
 * items and widgets.
 */
export function ReorderList<T>({
  items,
  label,
  itemName,
  onChange,
  render,
  disabled,
}: {
  items: readonly T[];
  label: string;
  itemName: (item: T) => string;
  onChange: (items: T[]) => void;
  render: (item: T, index: number) => ReactNode;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const helpId = useId();
  const [picked, setPicked] = useState<{ index: number; original: readonly T[] } | null>(null);
  const [announce, setAnnounce] = useState('');
  const focus = useRef<number | null>(null);
  const setFocus = (n: number) => {
    focus.current = n;
  };
  const listRef = useRef<HTMLUListElement>(null);
  const drag = useRef<number | null>(null);
  useEffect(() => {
    const n = focus.current;
    if (n === null) return;
    focus.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-handle="${n}"]`)?.focus();
  }, [items]);
  const move = (from: number, to: number) => {
    const next = [...items];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    onChange(next);
  };
  return (
    <>
      <p id={helpId} className="sr-only">
        {t('cp.studio.form.dndHelp')}
      </p>
      <p aria-live="assertive" className="sr-only">
        {announce}
      </p>
      <ul ref={listRef} aria-label={label} className="flex flex-col gap-1.5">
        {items.map((item, i) => (
          <li
            key={i}
            draggable={!disabled}
            onDragStart={() => (drag.current = i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag.current !== null && drag.current !== i) move(drag.current, i);
              drag.current = null;
            }}
            className={cn(
              'flex items-start gap-1.5 rounded-md border p-1.5',
              picked?.index === i && 'ring-2 ring-primary',
            )}
          >
            <button
              type="button"
              data-handle={i}
              disabled={disabled}
              aria-describedby={helpId}
              aria-pressed={picked?.index === i ? true : undefined}
              aria-label={t('cp.studio.kit.reorderHandle', {
                name: itemName(item),
                n: i + 1,
                of: items.length,
              })}
              className="mt-1 inline-flex min-h-6 min-w-6 cursor-grab items-center justify-center rounded text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onKeyDown={(e) => {
                if (e.key === ' ') {
                  e.preventDefault();
                  if (picked) {
                    setPicked(null);
                    setAnnounce(
                      t('cp.studio.kit.droppedAt', {
                        name: itemName(item),
                        n: i + 1,
                        of: items.length,
                      }),
                    );
                  } else {
                    setPicked({ index: i, original: items });
                    setAnnounce(
                      t('cp.studio.kit.pickedAt', {
                        name: itemName(item),
                        n: i + 1,
                        of: items.length,
                      }),
                    );
                  }
                } else if (e.key === 'Escape' && picked) {
                  e.preventDefault();
                  onChange([...picked.original]);
                  setFocus(picked.original.indexOf(item));
                  setPicked(null);
                  setAnnounce(t('cp.studio.form.cancelled', { name: itemName(item) }));
                } else if (picked && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                  e.preventDefault();
                  const to = i + (e.key === 'ArrowUp' ? -1 : 1);
                  if (to < 0 || to >= items.length) return;
                  move(i, to);
                  setPicked({ ...picked, index: to });
                  setFocus(to);
                  setAnnounce(t('cp.studio.kit.movedTo', { n: to + 1, of: items.length }));
                }
              }}
            >
              ⠿
            </button>
            <div className="min-w-0 flex-1">{render(item, i)}</div>
          </li>
        ))}
      </ul>
    </>
  );
}
