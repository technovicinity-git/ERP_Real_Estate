'use client';
// Permission matrix (09 §2.6 #2, wireframe §2.5): per module, entity rows × action columns;
// one scope per row; amount limits for limit-capable actions under the row; high-risk actions
// highlighted. Fully keyboard operable (checkboxes and selects in reading order).
import type {
  CatalogFieldEntity,
  CatalogModule,
  CatalogPermission,
  DataScope,
} from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nexus/ui';
import { useState } from 'react';

import { SCOPE_KEYS, useLabel } from '../common';
import {
  isRestricted,
  MATRIX_ACTIONS,
  type MatrixState,
  rowScope,
  setLimit,
  setMany,
  setRestrictions,
  setRowScope,
  splitActions,
  STAFF_SCOPES,
  toggle,
} from '../matrix-model';
import { RestrictionsDialog } from './RestrictionsDialog';

const ACTION_KEYS: Record<(typeof MATRIX_ACTIONS)[number], MessageKey> = {
  read: 'admin.action.read',
  create: 'admin.action.create',
  update: 'admin.action.update',
  delete: 'admin.action.delete',
  approve: 'admin.action.approve',
  post: 'admin.action.post',
  cancel: 'admin.action.cancel',
  export: 'admin.action.export',
  print: 'admin.action.print',
};

export const MONEY_INPUT = /^\d{1,16}(\.\d{1,2})?$/;

export interface PermissionMatrixProps {
  modules: readonly CatalogModule[];
  state: MatrixState;
  onChange: (next: MatrixState) => void;
  readOnly: boolean;
  /** Keys whose limit input holds an invalid amount. */
  invalidLimits: ReadonlySet<string>;
  /** Declared entity fields, for the condition builder. */
  fieldEntities?: readonly CatalogFieldEntity[];
}

export function PermissionMatrix({
  modules,
  state,
  onChange,
  readOnly,
  invalidLimits,
  fieldEntities = [],
}: PermissionMatrixProps) {
  const { t } = useI18n();
  const label = useLabel();
  const [restricting, setRestricting] = useState<CatalogPermission | null>(null);

  const cell = (p: CatalogPermission, scope: DataScope | null, text?: string) => (
    <label
      className={cn(
        'inline-flex min-h-8 min-w-8 items-center justify-center gap-1.5 rounded-control px-1',
        p.risk === 'high' && 'bg-danger-subtle',
      )}
      title={label(p.label)}
    >
      <Checkbox
        aria-label={`${label(p.label)}${p.risk === 'high' ? ` (${t('admin.roles.highRisk')})` : ''}${isRestricted(state.get(p.key)) ? ` (${t('admin.restrict.badge')})` : ''}`}
        checked={state.has(p.key)}
        disabled={readOnly}
        onCheckedChange={(on) => onChange(toggle(state, p, on === true, scope))}
      />
      {text ? <span className="text-xs whitespace-nowrap">{text}</span> : null}
      {isRestricted(state.get(p.key)) ? (
        <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
      ) : null}
    </label>
  );

  return (
    <div className="flex flex-col gap-6">
      {modules.map((m) => {
        const modulePermissions = m.entities.flatMap((e) => e.permissions);
        const allOn = modulePermissions.every((p) => state.has(p.key));
        const headingId = `matrix-${m.key}`;
        return (
          <section key={m.key} aria-labelledby={headingId} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={headingId} className="text-base font-semibold">
                {label(m.label)}
              </h3>
              {!readOnly && modulePermissions.length ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onChange(setMany(state, modulePermissions, !allOn))}
                >
                  {allOn
                    ? t('admin.roles.clearModule', { module: label(m.label) })
                    : t('admin.roles.selectModule', { module: label(m.label) })}
                </Button>
              ) : null}
            </div>
            {m.entities.length ? (
              <div
                role="region"
                aria-labelledby={headingId}
                // A read-only matrix has nothing focusable inside; on a phone it scrolls
                // sideways, so the region itself takes focus (axe scrollable-region-focusable).
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                className="relative overflow-x-auto rounded-card border"
              >
                <table className="w-full border-collapse text-sm" aria-labelledby={headingId}>
                  <thead>
                    <tr className="border-b bg-surface-muted text-xs text-muted-foreground">
                      <th
                        scope="col"
                        className="sticky left-0 z-10 bg-surface-muted px-3 py-2 text-left"
                      >
                        {t('admin.roles.entity')}
                      </th>
                      {MATRIX_ACTIONS.map((a) => (
                        <th key={a} scope="col" className="px-1 py-2 text-center whitespace-nowrap">
                          {t(ACTION_KEYS[a])}
                        </th>
                      ))}
                      <th scope="col" className="px-2 py-2 text-left">
                        {t('admin.roles.otherActions')}
                      </th>
                      <th scope="col" className="px-2 py-2 text-left">
                        {t('admin.roles.scope')}
                      </th>
                      <th scope="col" className="px-2 py-2 text-left">
                        {t('admin.restrict.column')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.entities.map((e) => {
                      const { standard, other } = splitActions(e.permissions);
                      const scope = rowScope(state, e.permissions);
                      const portal = e.permissions.every((p) => p.portal);
                      const anyStaffOn = e.permissions.some(
                        (p) => !p.portal && p.supportsScope && state.has(p.key),
                      );
                      const limited = e.permissions.filter(
                        (p) => p.supportsLimit && state.has(p.key),
                      );
                      return (
                        <FragmentRows key={e.key}>
                          <tr className="border-b last:border-0">
                            <th
                              scope="row"
                              className="sticky left-0 z-10 bg-surface px-3 py-1 text-left font-medium"
                            >
                              <span className="block first-letter:uppercase">{label(e.label)}</span>
                              <span className="font-mono text-[11px] font-normal text-muted-foreground">
                                {e.key}
                              </span>
                            </th>
                            {MATRIX_ACTIONS.map((a) => {
                              const p = standard.get(a);
                              return (
                                <td key={a} className="px-1 py-1 text-center">
                                  {p ? cell(p, scope) : <span aria-hidden="true">·</span>}
                                </td>
                              );
                            })}
                            <td className="px-2 py-1">
                              <div className="flex flex-wrap gap-1">
                                {other.map((p) => (
                                  <span key={p.key}>{cell(p, scope, p.action)}</span>
                                ))}
                              </div>
                            </td>
                            <td className="px-2 py-1">
                              {portal ? (
                                <span className="text-xs">{t(SCOPE_KEYS.self)}</span>
                              ) : (
                                <Select
                                  value={scope ?? ''}
                                  disabled={readOnly || !anyStaffOn}
                                  onValueChange={(v) =>
                                    onChange(setRowScope(state, e.permissions, v as DataScope))
                                  }
                                >
                                  <SelectTrigger
                                    className="h-control-sm w-36"
                                    aria-label={t('admin.roles.scopeFor', {
                                      entity: label(e.label),
                                    })}
                                  >
                                    <SelectValue
                                      placeholder={anyStaffOn ? t('admin.roles.mixed') : '—'}
                                    />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {STAFF_SCOPES.map((s) => (
                                      <SelectItem key={s} value={s}>
                                        {t(SCOPE_KEYS[s])}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                            </td>
                            <td className="px-2 py-1">
                              <div className="flex flex-wrap gap-1">
                                {e.permissions
                                  .filter((p) => state.has(p.key))
                                  .map((p) => (
                                    <Button
                                      key={p.key}
                                      type="button"
                                      variant={
                                        isRestricted(state.get(p.key)) ? 'secondary' : 'ghost'
                                      }
                                      size="sm"
                                      className="h-7 px-2 text-xs"
                                      // The name starts with the visible text (WCAG 2.5.3).
                                      aria-label={`${p.action}${
                                        isRestricted(state.get(p.key))
                                          ? ` · ${t('admin.restrict.badge')}`
                                          : ''
                                      }: ${t('admin.restrict.open', { permission: label(p.label) })}`}
                                      onClick={() => setRestricting(p)}
                                    >
                                      {p.action}
                                      {isRestricted(state.get(p.key))
                                        ? ` · ${t('admin.restrict.badge')}`
                                        : ''}
                                    </Button>
                                  ))}
                              </div>
                            </td>
                          </tr>
                          {limited.length ? (
                            <tr className="border-b bg-surface-muted/50">
                              <td colSpan={MATRIX_ACTIONS.length + 4} className="px-3 py-2">
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="text-xs font-medium">
                                    {t('admin.roles.limits')}
                                  </span>
                                  {limited.map((p) => {
                                    const id = `limit-${p.key}`;
                                    const invalid = invalidLimits.has(p.key);
                                    return (
                                      <span key={p.key} className="flex items-center gap-2">
                                        <label htmlFor={id} className="text-xs">
                                          {label(p.label)} — {t('admin.roles.upTo')}
                                        </label>
                                        <Input
                                          id={id}
                                          inputMode="decimal"
                                          className="h-control-sm w-36 text-right tabular-nums"
                                          placeholder={t('admin.roles.noLimit')}
                                          aria-invalid={invalid || undefined}
                                          aria-describedby={invalid ? `${id}-error` : undefined}
                                          readOnly={readOnly}
                                          value={state.get(p.key)?.amountLimit ?? ''}
                                          onChange={(ev) =>
                                            onChange(setLimit(state, p.key, ev.target.value.trim()))
                                          }
                                        />
                                        {invalid ? (
                                          <span id={`${id}-error`} className="text-xs text-danger">
                                            {t('admin.roles.limitInvalid')}
                                          </span>
                                        ) : null}
                                      </span>
                                    );
                                  })}
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </FragmentRows>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        );
      })}
      {restricting && state.get(restricting.key) ? (
        <RestrictionsDialog
          permission={restricting}
          grant={state.get(restricting.key)!}
          fields={fieldEntities.find((f) => f.key === entityKey(restricting.key))}
          readOnly={readOnly}
          onApply={(r) => onChange(setRestrictions(state, restricting.key, r))}
          onClose={() => setRestricting(null)}
        />
      ) : null}
    </div>
  );
}

const entityKey = (key: string) => key.slice(0, key.lastIndexOf('.'));

function FragmentRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
