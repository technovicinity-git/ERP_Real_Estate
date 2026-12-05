'use client';
// Studio · Settings (docs/04 §3.1 (15), P3-11): values of the licensed modules' typed settings
// for this client (late fee policy, grace days…), checked with the runtime's own rules
// (`settingValueProblem`; money/decimals as exact strings). `vendorLocked` settings can only be set
// here; the client sees them read-only. Each value is a `setSetting` operation; clearing goes
// back to the module default.
import { resolveText, type SettingDefinition, settingValueProblem } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { Badge, Button, Input, NativeSelect } from '@nexus/ui';
import { useState } from 'react';

import { useLive } from './effective';
import { DesignerBar } from './kit';
import type { DesignerProps } from './ObjectDesigner';
import { asText, setSettingValue, settingValue } from './ops';

const show = asText;

function parse(def: SettingDefinition, raw: string): unknown {
  if (def.type === 'boolean') return raw === 'true';
  if (def.type === 'int') return raw.trim() === '' ? raw : Number(raw);
  if (def.type === 'percent') return raw.trim() === '' ? raw : Number(raw);
  if (def.type === 'json') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw.trim();
}

export function SettingsEditor({ ctx, ops, canEdit, saving, onSave }: DesignerProps) {
  const { t, locale } = useI18n();
  const live = useLive(ctx, ops);
  const [edits, setEdits] = useState<Record<string, string | null>>({});
  const settings = live.metadata.settings;
  const groups = [...new Set(settings.map((s) => s.key.split('.')[0]!))];
  const problems = Object.entries(edits)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => {
      const def = settings.find((s) => s.key === k)!;
      const p = settingValueProblem(def, parse(def, v!));
      return p
        ? { level: 'error' as const, path: `settings.${k}`, code: 'invalid', message: p }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const save = () => {
    let next = ops;
    for (const [k, v] of Object.entries(edits)) {
      const def = settings.find((s) => s.key === k)!;
      next = setSettingValue(next, k, v === null ? undefined : parse(def, v));
    }
    onSave(next);
    setEdits({});
  };
  return (
    <div className="flex flex-col gap-4">
      <DesignerBar
        title={t('cp.studio.set.title')}
        subtitle={t('cp.studio.set.subtitle')}
        issues={problems}
        dirty={Object.keys(edits).length > 0}
        saving={saving}
        canEdit={canEdit && !problems.length}
        onSave={save}
      />
      {problems.length ? (
        <ul className="text-sm text-danger" role="alert">
          {problems.map((p) => (
            <li key={p.path}>
              {p.path.replace('settings.', '')}: {p.message}
            </li>
          ))}
        </ul>
      ) : null}
      {settings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('cp.studio.set.none')}</p>
      ) : null}
      {groups.map((g) => (
        <section key={g} aria-labelledby={`set-${g}`} className="flex flex-col gap-2">
          <h3 id={`set-${g}`} className="text-sm font-semibold uppercase text-muted-foreground">
            {g}
          </h3>
          <ul className="flex flex-col divide-y rounded-card border">
            {settings
              .filter((s) => s.key.startsWith(`${g}.`))
              .map((s) => {
                const stored = settingValue(ops, s.key);
                const current =
                  s.key in edits ? edits[s.key] : stored === undefined ? null : show(stored);
                const label = resolveText(s.label, locale);
                const set = (v: string | null) => setEdits({ ...edits, [s.key]: v });
                return (
                  <li
                    key={s.key}
                    className="grid gap-2 p-3 md:grid-cols-[minmax(0,1fr)_16rem_auto] md:items-center"
                  >
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">
                        {label}{' '}
                        {s.vendorLocked ? (
                          <Badge variant="outline" className="ms-1">
                            {t('cp.studio.set.locked')}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {s.key} · {t('cp.studio.set.default', { value: show(s.default) })}
                      </span>
                      {s.help ? (
                        <span className="text-xs text-muted-foreground">
                          {resolveText(s.help, locale)}
                        </span>
                      ) : null}
                    </div>
                    {s.type === 'boolean' || s.type === 'select' ? (
                      <NativeSelect
                        aria-label={label}
                        disabled={!canEdit}
                        value={current ?? ''}
                        onChange={(e) => set(e.target.value === '' ? null : e.target.value)}
                      >
                        <option value="">{t('cp.studio.set.useDefault')}</option>
                        {s.type === 'boolean' ? (
                          <>
                            <option value="true">{t('form.yes')}</option>
                            <option value="false">{t('form.no')}</option>
                          </>
                        ) : (
                          (s.options ?? []).map((o) => (
                            <option key={o.value} value={o.value}>
                              {resolveText(o.label, locale)}
                            </option>
                          ))
                        )}
                      </NativeSelect>
                    ) : (
                      <Input
                        aria-label={label}
                        disabled={!canEdit}
                        type={s.type === 'date' ? 'date' : 'text'}
                        inputMode={
                          ['int', 'decimal', 'money', 'percent'].includes(s.type)
                            ? 'decimal'
                            : undefined
                        }
                        placeholder={show(s.default)}
                        value={current ?? ''}
                        onChange={(e) => set(e.target.value === '' ? null : e.target.value)}
                      />
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!canEdit || (stored === undefined && !(s.key in edits))}
                      onClick={() => set(null)}
                    >
                      {t('cp.studio.set.reset')}
                    </Button>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}
