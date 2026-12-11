'use client';
// Menus, reports, dashboards, print templates and workflow steps (09 §2.6 #4–#5): one checkbox
// each, grouped by module. Same state as the matrix (they are all permission keys).
import type { CatalogModule } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import { Checkbox, EmptyState } from '@nexus/ui';

import { useLabel } from '../common';
import { type MatrixState, toggle } from '../matrix-model';

export function ResourcesPanel({
  modules,
  state,
  onChange,
  readOnly,
}: {
  modules: readonly CatalogModule[];
  state: MatrixState;
  onChange: (next: MatrixState) => void;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const label = useLabel();
  const withResources = modules.filter((m) => m.resources.length);
  if (!withResources.length)
    return <EmptyState headingLevel={3} title={t('admin.roles.noResources')} />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {withResources.map((m) => (
        <fieldset key={m.key} className="flex flex-col gap-2 rounded-card border p-4">
          <legend className="px-1 text-sm font-semibold">{label(m.label)}</legend>
          {m.resources.map((r) => {
            const id = `resource-${r.key}`;
            return (
              <div key={r.key} className="flex min-h-6 items-start gap-3">
                <Checkbox
                  id={id}
                  checked={state.has(r.key)}
                  disabled={readOnly}
                  onCheckedChange={(on) => onChange(toggle(state, r, on === true, null))}
                />
                <label htmlFor={id} className="text-sm">
                  {label(r.label)}
                  <span className="block font-mono text-[11px] text-muted-foreground">{r.key}</span>
                </label>
              </div>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}
