'use client';
// Field access (09 §2.4, wireframe §2.6): per entity, each field Hidden / Mask / Read / Edit.
// Edit is the default (no rule saved). Sensitive (PII) fields are marked.
import { useSetRoleFieldAccess } from '@nexus/api-client';
import type { AdminCatalogResponse, FieldAccessLevel, FieldRule } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { EmptyState, SaveBar, StatusBadge, toast } from '@nexus/ui';
import { useMemo, useState } from 'react';

import { ErrorAlert, useLabel } from '../common';

const LEVELS: { level: FieldAccessLevel; key: MessageKey }[] = [
  { level: 'hidden', key: 'admin.fields.hidden' },
  { level: 'mask', key: 'admin.fields.mask' },
  { level: 'read', key: 'admin.fields.read' },
  { level: 'edit', key: 'admin.fields.edit' },
];

const ruleKey = (entity: string, field: string) => `${entity}\u0000${field}`;

export function FieldAccessGrid({
  roleId,
  catalog,
  saved,
  readOnly,
}: {
  roleId: string;
  catalog: AdminCatalogResponse;
  saved: readonly FieldRule[];
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const label = useLabel();
  const save = useSetRoleFieldAccess(roleId);
  const savedMap = useMemo(
    () => new Map(saved.map((r) => [ruleKey(r.entity, r.field), r.access])),
    [saved],
  );
  const [levels, setLevels] = useState<Map<string, FieldAccessLevel>>(() => new Map(savedMap));

  const levelOf = (entity: string, field: string) => levels.get(ruleKey(entity, field)) ?? 'edit';
  const changed = catalog.fieldEntities.flatMap((e) =>
    e.fields.filter(
      (f) => levelOf(e.key, f.name) !== (savedMap.get(ruleKey(e.key, f.name)) ?? 'edit'),
    ),
  ).length;

  const submit = () => {
    const rules: FieldRule[] = [];
    for (const e of catalog.fieldEntities) {
      for (const f of e.fields) {
        const access = levelOf(e.key, f.name);
        if (access !== 'edit') rules.push({ entity: e.key, field: f.name, access });
      }
    }
    save.mutate(rules, { onSuccess: () => toast.success(t('admin.saved')) });
  };

  if (!catalog.fieldEntities.length) {
    return <EmptyState headingLevel={3} title={t('admin.fields.none')} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t('admin.fields.description')}</p>
      <ErrorAlert error={save.error} />
      {catalog.fieldEntities.map((e) => (
        <section key={e.key} aria-labelledby={`fields-${e.key}`} className="flex flex-col gap-2">
          <h3 id={`fields-${e.key}`} className="text-base font-semibold">
            {label(e.label)}{' '}
            <span className="font-mono text-xs text-muted-foreground">{e.key}</span>
          </h3>
          <div className="relative overflow-x-auto rounded-card border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b bg-surface-muted text-xs text-muted-foreground">
                  <th scope="col" className="px-3 py-2 text-left">
                    {t('admin.fields.field')}
                  </th>
                  {LEVELS.map((l) => (
                    <th key={l.level} scope="col" className="px-2 py-2 text-center">
                      {t(l.key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {e.fields.map((f) => (
                  <tr key={f.name} className="border-b last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {label(f.label)}
                      {f.sensitive ? (
                        <StatusBadge tone="warning" className="ms-2">
                          {t('admin.fields.sensitive')}
                        </StatusBadge>
                      ) : null}
                    </th>
                    {LEVELS.map((l) => (
                      <td key={l.level} className="px-2 py-2 text-center">
                        <input
                          type="radio"
                          className="size-4 accent-primary"
                          name={`${roleId}-${e.key}-${f.name}`}
                          aria-label={`${label(f.label)}: ${t(l.key)}`}
                          checked={levelOf(e.key, f.name) === l.level}
                          disabled={readOnly}
                          onChange={() =>
                            setLevels((m) => new Map(m).set(ruleKey(e.key, f.name), l.level))
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <SaveBar
        dirty={changed > 0}
        message={t('admin.unsaved', { count: changed })}
        saveLabel={t('admin.save')}
        savingLabel={t('admin.saving')}
        discardLabel={t('admin.discard')}
        regionLabel={t('admin.unsavedRegion')}
        saving={save.isPending}
        onSave={submit}
        onDiscard={() => setLevels(new Map(savedMap))}
      />
    </div>
  );
}
