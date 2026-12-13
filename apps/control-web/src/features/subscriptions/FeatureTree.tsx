'use client';
// Feature selection before delivery (docs/04 §3.3, P3-02b): module → feature → sub-feature →
// items, with search and expand-all. Selecting pulls in what it needs (announced); deselecting
// something others need asks first and shows what will disappear. Always-on modules can't be
// cleared. The same pure rules run on the server (@nexus/core-metadata selection).
import type { CatalogResponse } from '@nexus/control-contracts';
import {
  deselectFeature,
  type FeatureNode,
  type FeatureSelection,
  indexTree,
  resolveText,
  selectFeature,
  toggleItem,
} from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { ChevronDownIcon, ChevronRightIcon, SearchIcon } from '@nexus/icons';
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
  Input,
  MoneyText,
  Skeleton,
} from '@nexus/ui';
import { useId, useMemo, useState } from 'react';

import { useRemovalImpact } from '../console/hooks';

export interface FeatureTreeProps {
  catalog: CatalogResponse;
  selection: FeatureSelection;
  onChange: (next: FeatureSelection) => void;
  disabled?: boolean;
}

function matches(node: FeatureNode, q: string, locale: 'en' | 'bn'): boolean {
  if (!q) return true;
  const text = `${node.key} ${resolveText(node.label, locale)} ${node.label.en}`.toLowerCase();
  return text.includes(q) || node.children.some((c) => matches(c, q, locale));
}

export function FeatureTree({ catalog, selection, onChange, disabled = false }: FeatureTreeProps) {
  const { t, locale } = useI18n();
  const tree = catalog.tree as FeatureNode[];
  const index = useMemo(() => indexTree(tree), [tree]);
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(tree.map((m) => m.key)));
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<{ key: string; dependents: string[] } | null>(null);
  const selected = new Set([...selection.modules, ...selection.features]);
  const label = (key: string) => {
    const n = index.get(key);
    return n ? resolveText(n.label, locale) : key;
  };
  const search = q.trim().toLowerCase();

  const toggle = (node: FeatureNode, on: boolean) => {
    if (on) {
      const r = selectFeature(tree, selection, node.key);
      onChange(r.selection);
      setNotice(
        r.added.length
          ? t('cp.tree.alsoSelected', {
              name: label(node.key),
              list: r.added.map(label).join(', '),
            })
          : null,
      );
      return;
    }
    const r = deselectFeature(tree, selection, node.key);
    if (r.ok) {
      onChange(r.selection);
      setNotice(null);
    } else if (r.reason === 'has_dependents') {
      setPending({ key: node.key, dependents: r.dependents });
    }
  };

  const confirmCascade = () => {
    if (!pending) return;
    const r = deselectFeature(tree, selection, pending.key, { cascade: true });
    if (r.ok) {
      onChange(r.selection);
      setNotice(t('cp.tree.removed', { list: r.removed.map(label).join(', ') }));
    }
    setPending(null);
  };

  const flip = (key: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const renderNode = (node: FeatureNode, depth: number) => {
    if (!matches(node, search, locale)) return null;
    const isOn = selected.has(node.key);
    const open = search ? true : expanded.has(node.key);
    const hasKids = node.children.length > 0 || (isOn && node.items.length > 0);
    const price =
      catalog.prices[node.key] ?? (node.priceMonthly !== null ? String(node.priceMonthly) : null);
    const inactive = catalog.inactive.includes(node.key) && !isOn;
    const id = `node-${node.key.replace(/\./g, '-')}`;
    return (
      <li key={node.key} className="flex flex-col">
        <div
          className="flex min-h-11 items-center gap-2 rounded-control px-2 hover:bg-surface-muted"
          style={{ paddingInlineStart: `${depth * 1.5 + 0.5}rem` }}
        >
          {hasKids ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-expanded={open}
              aria-label={
                open
                  ? t('cp.tree.collapse', { name: resolveText(node.label, locale) })
                  : t('cp.tree.expand', { name: resolveText(node.label, locale) })
              }
              onClick={() => flip(node.key)}
            >
              {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
            </Button>
          ) : (
            <span className="size-7" aria-hidden />
          )}
          <Checkbox
            id={id}
            checked={isOn}
            disabled={disabled || node.alwaysOn || inactive}
            onCheckedChange={(v) => toggle(node, v === true)}
            aria-describedby={`${id}-desc`}
          />
          <div className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {/* The name is the checkbox's label; key and badges describe it. */}
            <label htmlFor={id} className={node.kind === 'module' ? 'font-semibold' : ''}>
              {resolveText(node.label, locale)}
            </label>
            <span id={`${id}-desc`} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">{node.key}</span>
              {node.alwaysOn ? <Badge variant="secondary">{t('cp.tree.alwaysOn')}</Badge> : null}
              {inactive ? <Badge variant="outline">{t('cp.tree.notOnSale')}</Badge> : null}
            </span>
          </div>
          {price && price !== '0' ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              <MoneyText amount={price} locale={locale} />
            </span>
          ) : null}
        </div>
        {open && isOn && node.items.length > 0 ? (
          <ul
            className="flex flex-col"
            aria-label={t('cp.tree.items', { name: resolveText(node.label, locale) })}
          >
            {node.items.map((item) => {
              const itemId = `item-${item.id.replace(/[^a-z0-9]/gi, '-')}`;
              const enabled = !selection.disabledItems.includes(item.id);
              return (
                <li
                  key={item.id}
                  className="flex min-h-9 items-center gap-2 px-2"
                  style={{ paddingInlineStart: `${(depth + 1) * 1.5 + 2.25}rem` }}
                >
                  <Checkbox
                    id={itemId}
                    checked={enabled}
                    disabled={disabled}
                    onCheckedChange={(v) => onChange(toggleItem(selection, item.id, v === true))}
                  />
                  <label htmlFor={itemId} className="text-sm">
                    <span className="text-muted-foreground">
                      {t(`cp.tree.kind.${item.kind}` as 'cp.tree.kind.reports')}:{' '}
                    </span>
                    <span className="font-mono text-xs">{item.key}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : null}
        {open && node.children.length > 0 ? (
          <ul className="flex flex-col">{node.children.map((c) => renderNode(c, depth + 1))}</ul>
        ) : null}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <SearchIcon
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('cp.tree.search')}
            aria-label={t('cp.tree.search')}
            className="ps-9"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setExpanded(new Set(index.keys()))}
        >
          {t('cp.tree.expandAll')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setExpanded(new Set())}>
          {t('cp.tree.collapseAll')}
        </Button>
      </div>
      <p aria-live="polite" className="min-h-5 text-sm text-info-subtle-foreground">
        {notice}
      </p>
      <ul className="flex flex-col rounded-card border p-1" aria-label={t('cp.tree.label')}>
        {tree.map((m) => renderNode(m, 0))}
      </ul>
      <CascadeDialog
        pending={pending}
        label={label}
        onCancel={() => setPending(null)}
        onConfirm={confirmCascade}
      />
    </div>
  );
}

function CascadeDialog({
  pending,
  label,
  onCancel,
  onConfirm,
}: {
  pending: { key: string; dependents: string[] } | null;
  label: (key: string) => string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const keys = pending ? [pending.key, ...pending.dependents] : [];
  return (
    <Dialog open={Boolean(pending)} onOpenChange={(o) => (o ? undefined : onCancel())}>
      <DialogContent closeLabel={t('cp.cancel')}>
        <DialogHeader>
          <DialogTitle>
            {pending ? t('cp.tree.cascadeTitle', { name: label(pending.key) }) : ''}
          </DialogTitle>
          <DialogDescription>{t('cp.tree.cascadeText')}</DialogDescription>
        </DialogHeader>
        <ul className="list-disc ps-5 text-sm">
          {pending?.dependents.map((d) => (
            <li key={d}>
              {label(d)} <span className="font-mono text-xs text-muted-foreground">{d}</span>
            </li>
          ))}
        </ul>
        {pending ? <RemovalPanel remove={keys} /> : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t('cp.tree.keep')}
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>
            {t('cp.tree.removeAll', { count: keys.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "What will be removed" (04 §3.3): entities, menus, reports, prints, permissions of `remove`. */
export function RemovalPanel({ remove }: { remove: readonly string[] }) {
  const { t } = useI18n();
  const impact = useRemovalImpact(remove);
  const headingId = useId();
  if (!remove.length) return null;
  const groups = impact.data
    ? ([
        ['entities', impact.data.entities],
        ['menus', impact.data.menus],
        ['reports', impact.data.reports],
        ['printTemplates', impact.data.printTemplates],
        ['permissions', impact.data.permissions],
      ] as const)
    : [];
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-card border border-warning/40 bg-warning-subtle p-3 text-warning-subtle-foreground"
    >
      <h3 id={headingId} className="text-sm font-semibold">
        {t('cp.tree.impactTitle')}
      </h3>
      {impact.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : impact.isError ? (
        <p className="text-sm">{t('cp.tree.impactFailed')}</p>
      ) : (
        <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
          {groups.map(([kind, keys]) => (
            <div key={kind} className="contents">
              <dt className="font-medium">{t(`cp.tree.impact.${kind}`, { count: keys.length })}</dt>
              <dd className="font-mono text-xs break-words">
                {keys.length ? keys.slice(0, 12).join(', ') + (keys.length > 12 ? ' …' : '') : '—'}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
