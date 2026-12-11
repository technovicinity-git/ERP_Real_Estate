'use client';
// Studio · Menus (docs/04 §3.1 (12), P3-11): the runtime's navigation tree — groups and their
// items — reordered by keyboard or drag, relabelled EN/BN, items removed or added (e.g. a custom
// entity's list `/e/x/site_visit`). Visibility stays a permission per item (`menu.<key>`). Saves
// the whole menu (`putMenu`); "Restore base" goes back to the modules' menu.
import type { Menu as MenuInput } from '@nexus/core-metadata';
import { MenuSchema, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import { Button, Input, NativeSelect } from '@nexus/ui';
import { useEffect, useMemo } from 'react';

import { issuesFor, liveCheck, useLive } from './effective';
import { DesignerBar, DesktopNotice, Problems, ReorderList, useHistory } from './kit';
import type { DesignerProps } from './ObjectDesigner';
import { setMenu } from './ops';

type Menu = MenuInput;

export function MenuEditor({ ctx, ops, canEdit, saving, onSave }: DesignerProps) {
  const { t, locale } = useI18n();
  const live = useLive(ctx, ops);
  const original = live.metadata.menu;
  const history = useHistory<Menu>(original);
  useEffect(() => history.reset(original), [original]); // eslint-disable-line react-hooks/exhaustive-deps
  const menu = history.value;
  const changed = ops.some((o) => o['op'] === 'putMenu' || o['op'] === 'hideMenuItem');
  const nextOps = useMemo(() => setMenu(ops, menu as Record<string, unknown>), [ops, menu]);
  const issues = issuesFor(liveCheck(ctx, nextOps).issues, 'menu');
  const shape = MenuSchema.safeParse(menu);
  const allIssues = shape.success
    ? issues
    : [
        ...issues,
        ...shape.error.issues.map((i) => ({
          level: 'error' as const,
          path: `menu.${i.path.join('.')}`,
          code: i.code,
          message: i.message,
        })),
      ];
  const dirty = JSON.stringify(menu) !== JSON.stringify(original);
  const disabled = !canEdit;
  const entityPaths = live.metadata.entities.map((e) => ({
    path: `/e/${e.key.replace('.', '/')}`,
    label: e.labelPlural ?? e.label,
    key: e.key,
  }));
  const setGroup = (g: number, fn: (x: Menu['groups'][number]) => Menu['groups'][number]) =>
    history.set({ ...menu, groups: menu.groups.map((x, i) => (i === g ? fn(x) : x)) });
  return (
    <div className="flex flex-col gap-4">
      <DesktopNotice />
      <DesignerBar
        title={t('cp.studio.menu.title')}
        subtitle={t('cp.studio.menu.subtitle')}
        issues={allIssues}
        dirty={dirty}
        saving={saving}
        canEdit={canEdit}
        onSave={() => onSave(nextOps)}
        history={history}
      >
        {canEdit && changed ? (
          <Button size="sm" variant="ghost" onClick={() => onSave(setMenu(ops, null))}>
            {t('cp.studio.kit.restoreBase')}
          </Button>
        ) : null}
      </DesignerBar>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <ReorderList
          items={menu.groups}
          label={t('cp.studio.menu.groups')}
          itemName={(g) => resolveText(g.label, locale)}
          disabled={disabled}
          onChange={(groups) => history.set({ ...menu, groups })}
          render={(g, gi) => (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <Input
                  aria-label={t('cp.studio.menu.groupEn', { key: g.key })}
                  disabled={disabled}
                  value={g.label.en}
                  onChange={(e) =>
                    setGroup(gi, (x) => ({ ...x, label: { ...x.label, en: e.target.value } }))
                  }
                />
                <Input
                  aria-label={t('cp.studio.menu.groupBn', { key: g.key })}
                  lang="bn"
                  disabled={disabled}
                  value={g.label.bn ?? ''}
                  onChange={(e) =>
                    setGroup(gi, (x) => ({
                      ...x,
                      label: e.target.value
                        ? { ...x.label, bn: e.target.value }
                        : { en: x.label.en },
                    }))
                  }
                />
              </div>
              <ReorderList
                items={g.items}
                label={t('cp.studio.menu.itemsOf', { name: resolveText(g.label, locale) })}
                itemName={(it) => resolveText(it.label, locale)}
                disabled={disabled}
                onChange={(items) => setGroup(gi, (x) => ({ ...x, items }))}
                render={(it, ii) => (
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1.5 text-sm">
                    <Input
                      aria-label={t('cp.studio.menu.itemEn', { key: it.key })}
                      disabled={disabled}
                      value={it.label.en}
                      onChange={(e) =>
                        setGroup(gi, (x) => ({
                          ...x,
                          items: x.items.map((y, j) =>
                            j === ii ? { ...y, label: { ...y.label, en: e.target.value } } : y,
                          ),
                        }))
                      }
                    />
                    <Input
                      aria-label={t('cp.studio.menu.itemBn', { key: it.key })}
                      lang="bn"
                      disabled={disabled}
                      value={it.label.bn ?? ''}
                      onChange={(e) =>
                        setGroup(gi, (x) => ({
                          ...x,
                          items: x.items.map((y, j) =>
                            j === ii
                              ? {
                                  ...y,
                                  label: e.target.value
                                    ? { ...y.label, bn: e.target.value }
                                    : { en: y.label.en },
                                }
                              : y,
                          ),
                        }))
                      }
                    />
                    <span
                      className="truncate font-mono text-xs text-muted-foreground"
                      title={`menu.${it.key}`}
                    >
                      {it.path}
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      disabled={disabled}
                      aria-label={t('cp.studio.menu.removeItem', {
                        name: resolveText(it.label, locale),
                      })}
                      onClick={() =>
                        history.set({
                          ...menu,
                          groups: menu.groups
                            .map((x, i) =>
                              i === gi ? { ...x, items: x.items.filter((_, j) => j !== ii) } : x,
                            )
                            .filter((x) => x.items.length > 0),
                        })
                      }
                    >
                      <TrashIcon aria-hidden className="size-4" />
                    </Button>
                  </div>
                )}
              />
              <AddItem
                disabled={disabled}
                options={entityPaths.filter(
                  (p) => !menu.groups.some((x) => x.items.some((y) => y.path === p.path)),
                )}
                onAdd={(p) => {
                  const key = `${g.key}.${p.key.split('.')[1]}`.slice(0, 80);
                  setGroup(gi, (x) => ({
                    ...x,
                    items: [...x.items, { key, label: p.label, path: p.path }],
                  }));
                }}
              />
            </div>
          )}
        />
        <aside className="flex flex-col gap-2" aria-label={t('cp.studio.kit.problems')}>
          <h3 className="text-sm font-semibold">{t('cp.studio.kit.problems')}</h3>
          <Problems issues={allIssues} />
          <p className="text-xs text-muted-foreground">{t('cp.studio.menu.permissionHint')}</p>
        </aside>
      </div>
    </div>
  );
}

function AddItem({
  options,
  onAdd,
  disabled,
}: {
  options: { path: string; label: { en: string; bn?: string | undefined }; key: string }[];
  onAdd: (p: { path: string; label: { en: string; bn?: string | undefined }; key: string }) => void;
  disabled: boolean;
}) {
  const { t, locale } = useI18n();
  if (!options.length) return null;
  return (
    <div className="flex items-center gap-2">
      <PlusIcon aria-hidden className="size-4 text-muted-foreground" />
      <NativeSelect
        aria-label={t('cp.studio.menu.addItem')}
        disabled={disabled}
        className="w-auto"
        value=""
        onChange={(e) => {
          const p = options.find((o) => o.path === e.target.value);
          if (p) onAdd(p);
        }}
      >
        <option value="">{t('cp.studio.menu.addItem')}</option>
        {options.map((o) => (
          <option key={o.path} value={o.path}>
            {resolveText(o.label, locale)} ({o.path})
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
