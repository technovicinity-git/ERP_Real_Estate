'use client';
// Studio · Role templates (docs/04 §3.1 (13), 09 §2.3, P3-11): named bundles of permission keys
// shipped as starting points — keys (or globs like `re.unit.*`) with a data scope, plus field
// access defaults. The client's admin owns roles afterwards; package updates never overwrite a
// client-edited role. Saves `putRoleTemplate`.
import { DATA_SCOPES, resolveText, type RoleTemplate } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import { Button, Checkbox, Input, NativeSelect } from '@nexus/ui';
import { useMemo, useState } from 'react';

import { I18nInputs, Prop } from './kit';
import { type DesignerProps, ObjectDesigner } from './ObjectDesigner';

type Role = RoleTemplate;
type Grant = Role['grants'][number];

export function RoleEditor(props: DesignerProps) {
  const { t, locale } = useI18n();
  const permissions = props.ctx.permissions;
  return (
    <ObjectDesigner<Role>
      kind="role"
      props={props}
      title={t('cp.studio.role.title')}
      newLabel={t('cp.studio.role.new')}
      pickHint={t('cp.studio.role.pickHint')}
      meta={(r) => t('cp.studio.role.grantsN', { n: r.grants.length })}
      build={({ key, label }) => ({
        key: key.replace(/\./g, '_'),
        label,
        grants: [{ key: permissions[0]?.key ?? 'core.user.read', scope: 'company' }],
        fieldAccess: [],
      })}
      editor={({ value: r, set, live, canEdit }) => (
        <RoleForm
          r={r}
          set={set}
          disabled={!canEdit}
          permissions={permissions}
          entities={live.entities.map((e) => ({
            key: e.key,
            label: resolveText(e.label, locale),
            fields: e.fields.map((f) => ({ key: f.key, label: resolveText(f.label, locale) })),
          }))}
        />
      )}
    />
  );
}

function RoleForm({
  r,
  set,
  disabled,
  permissions,
  entities,
}: {
  r: Role;
  set: (r: Role) => void;
  disabled: boolean;
  permissions: DesignerProps['ctx']['permissions'];
  entities: { key: string; label: string; fields: { key: string; label: string }[] }[];
}) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const [glob, setGlob] = useState('');
  const granted = new Map(r.grants.map((g) => [g.key, g]));
  const byModule = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, typeof permissions>();
    for (const p of permissions) {
      if (
        needle &&
        !p.key.includes(needle) &&
        !resolveText(p.label, locale).toLowerCase().includes(needle)
      )
        continue;
      map.set(p.module, [...(map.get(p.module) ?? []), p]);
    }
    return [...map.entries()];
  }, [permissions, q, locale]);
  const toggle = (key: string, on: boolean) =>
    set({
      ...r,
      grants: on ? [...r.grants, { key, scope: 'company' }] : r.grants.filter((g) => g.key !== key),
    });
  const setScope = (key: string, scope: Grant['scope']) =>
    set({ ...r, grants: r.grants.map((g) => (g.key === key ? { ...g, scope } : g)) });
  const globs = r.grants.filter((g) => g.key.endsWith('*'));
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <I18nInputs
          label={t('cp.studio.kit.label')}
          value={r.label}
          onChange={(label) => set({ ...r, label })}
          disabled={disabled}
        />
        <I18nInputs
          label={t('cp.studio.role.description')}
          value={r.description}
          required={false}
          onChange={(d) =>
            set({ ...r, ...(d.en ? { description: d } : { description: undefined }) })
          }
          disabled={disabled}
        />
      </div>
      <p className="text-sm text-muted-foreground">{t('cp.studio.role.hint')}</p>
      <section aria-labelledby="role-grants" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="role-grants" className="text-sm font-semibold">
            {t('cp.studio.role.grants', { n: r.grants.length })}
          </h3>
          <Input
            aria-label={t('cp.studio.role.searchPermissions')}
            placeholder={t('cp.studio.role.searchPermissions')}
            className="w-64"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="max-h-[28rem] overflow-y-auto rounded-card border p-2">
          {byModule.map(([module, list]) => (
            <fieldset key={module} className="mb-3 flex flex-col gap-1" disabled={disabled}>
              <legend className="text-xs font-semibold uppercase text-muted-foreground">
                {module}
              </legend>
              {list.map((p) => {
                const g = granted.get(p.key);
                return (
                  <div
                    key={p.key}
                    className="grid grid-cols-[auto_minmax(0,1fr)_9rem] items-center gap-2 text-sm"
                  >
                    <Checkbox
                      aria-label={p.key}
                      checked={!!g}
                      onCheckedChange={(c) => toggle(p.key, c === true)}
                    />
                    <span className="truncate">
                      {resolveText(p.label, locale)}{' '}
                      <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
                    </span>
                    {g ? (
                      <NativeSelect
                        aria-label={t('cp.studio.role.scopeOf', { key: p.key })}
                        value={g.scope ?? 'company'}
                        onChange={(e) => setScope(p.key, e.target.value as Grant['scope'])}
                      >
                        {DATA_SCOPES.map((s) => (
                          <option key={s} value={s}>
                            {t(`cp.studio.role.scopes.${s}`)}
                          </option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Prop label={t('cp.studio.role.glob')} hint={t('cp.studio.role.globHint')}>
            {(id) => (
              <Input
                id={id}
                className="w-56 font-mono"
                disabled={disabled}
                value={glob}
                onChange={(e) => setGlob(e.target.value.trim())}
              />
            )}
          </Prop>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              disabled ||
              !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*\.\*$/.test(glob) ||
              granted.has(glob)
            }
            onClick={() => {
              toggle(glob, true);
              setGlob('');
            }}
          >
            <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.kit.add')}
          </Button>
        </div>
        {globs.length ? (
          <ul className="flex flex-wrap gap-2">
            {globs.map((g) => (
              <li
                key={g.key}
                className="flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-xs"
              >
                {g.key}
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-6"
                  disabled={disabled}
                  aria-label={t('cp.studio.kit.removeItem')}
                  onClick={() => toggle(g.key, false)}
                >
                  <TrashIcon aria-hidden className="size-3" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section aria-labelledby="role-fields" className="flex flex-col gap-2">
        <h3 id="role-fields" className="text-sm font-semibold">
          {t('cp.studio.role.fieldAccess')}
        </h3>
        {(r.fieldAccess ?? []).map((fa, i) => {
          const e = entities.find((x) => x.key === fa.entity);
          const upd = (patch: Partial<typeof fa>) =>
            set({
              ...r,
              fieldAccess: (r.fieldAccess ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)),
            });
          return (
            <div
              key={i}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto] items-center gap-1.5"
            >
              <NativeSelect
                aria-label={t('cp.studio.role.faEntity', { n: i + 1 })}
                disabled={disabled}
                value={fa.entity}
                onChange={(ev) =>
                  upd({
                    entity: ev.target.value,
                    field: entities.find((x) => x.key === ev.target.value)?.fields[0]?.key ?? 'id',
                  })
                }
              >
                {entities.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label={t('cp.studio.role.faField', { n: i + 1 })}
                disabled={disabled}
                value={fa.field}
                onChange={(ev) => upd({ field: ev.target.value })}
              >
                {(e?.fields ?? []).map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label={t('cp.studio.role.faAccess', { n: i + 1 })}
                disabled={disabled}
                value={fa.access}
                onChange={(ev) => upd({ access: ev.target.value as typeof fa.access })}
              >
                {(['hidden', 'read', 'mask', 'edit'] as const).map((a) => (
                  <option key={a} value={a}>
                    {t(`cp.studio.role.access.${a}`)}
                  </option>
                ))}
              </NativeSelect>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={disabled}
                aria-label={t('cp.studio.role.faRemove', { n: i + 1 })}
                onClick={() =>
                  set({ ...r, fieldAccess: (r.fieldAccess ?? []).filter((_, j) => j !== i) })
                }
              >
                <TrashIcon aria-hidden className="size-4" />
              </Button>
            </div>
          );
        })}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !entities.length}
            onClick={() =>
              set({
                ...r,
                fieldAccess: [
                  ...(r.fieldAccess ?? []),
                  {
                    entity: entities[0]!.key,
                    field: entities[0]!.fields[0]?.key ?? 'id',
                    access: 'read',
                  },
                ],
              })
            }
          >
            <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.role.faAdd')}
          </Button>
        </div>
      </section>
    </>
  );
}
