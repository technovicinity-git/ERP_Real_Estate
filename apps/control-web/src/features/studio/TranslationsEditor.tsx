'use client';
// Studio · Translations (docs/04 §3.1 (14), P3-11): an EN/BN label grid over the entities' fields
// and menu items with a missing-Bangla finder; an override is a `putTranslation` operation
// (`<entity>.field.<field>`, `menu.<item>`); clearing it goes back to the module's label.
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Checkbox,
  Input,
  NativeSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nexus/ui';
import { useMemo, useState } from 'react';

import { useLive } from './effective';
import { DesignerBar, Prop } from './kit';
import type { DesignerProps } from './ObjectDesigner';
import { type I18n, setTranslation, translationOf } from './ops';

interface Row {
  key: string;
  base: I18n;
}

export function TranslationsEditor({ ctx, ops, canEdit, saving, onSave }: DesignerProps) {
  const { t, locale } = useI18n();
  const live = useLive(ctx, ops);
  const [scope, setScope] = useState<string>('menu');
  const [missingOnly, setMissingOnly] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const rows: Row[] = useMemo(() => {
    if (scope === 'menu')
      return live.metadata.menu.groups.flatMap((g) =>
        g.items.map((i) => ({ key: `menu.${i.key}`, base: i.label })),
      );
    const e = live.metadata.entities.find((x) => x.key === scope);
    return [
      ...(e ? [{ key: `${e.key}.label`, base: e.label }] : []),
      ...(e?.fields ?? []).map((f) => ({ key: `${e!.key}.field.${f.key}`, base: f.label })),
    ];
  }, [live, scope]);
  const value = (loc: 'en' | 'bn', key: string) =>
    edits[`${loc}|${key}`] ?? translationOf(ops, loc, key) ?? '';
  const shown = rows.filter((r) => !missingOnly || (!r.base.bn && !value('bn', r.key)));
  const missing = rows.filter((r) => !r.base.bn && !value('bn', r.key)).length;
  const dirty = Object.keys(edits).length > 0;
  const save = () => {
    let next = ops;
    for (const [k, text] of Object.entries(edits)) {
      const [loc, key] = k.split('|') as ['en' | 'bn', string];
      next = setTranslation(next, loc, key, text);
    }
    onSave(next);
    setEdits({});
  };
  return (
    <div className="flex flex-col gap-4">
      <DesignerBar
        title={t('cp.studio.tr.title')}
        subtitle={t('cp.studio.tr.subtitle')}
        issues={[]}
        dirty={dirty}
        saving={saving}
        canEdit={canEdit}
        onSave={save}
      />
      <div className="flex flex-wrap items-end gap-4">
        <Prop label={t('cp.studio.tr.scope')}>
          {(id) => (
            <NativeSelect
              id={id}
              className="w-72"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="menu">{t('cp.studio.tr.menu')}</option>
              {live.metadata.entities.map((e) => (
                <option key={e.key} value={e.key}>
                  {resolveText(e.label, locale)} ({e.key})
                </option>
              ))}
            </NativeSelect>
          )}
        </Prop>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <Checkbox checked={missingOnly} onCheckedChange={(c) => setMissingOnly(c === true)} />
          {t('cp.studio.tr.missingOnly', { n: missing })}
        </label>
      </div>
      <div className="relative overflow-x-auto rounded-card border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('cp.studio.kit.key')}</TableHead>
              <TableHead scope="col">{t('cp.studio.tr.moduleLabel')}</TableHead>
              <TableHead scope="col">{t('cp.studio.tr.overrideEn')}</TableHead>
              <TableHead scope="col">{t('cp.studio.tr.overrideBn')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-mono text-xs">{r.key}</TableCell>
                <TableCell className="text-sm">
                  {r.base.en}
                  <span className="block text-muted-foreground" lang="bn">
                    {r.base.bn ?? t('cp.studio.tr.noBn')}
                  </span>
                </TableCell>
                <TableCell>
                  <Input
                    aria-label={t('cp.studio.tr.enFor', { key: r.key })}
                    disabled={!canEdit}
                    value={value('en', r.key)}
                    onChange={(e) => setEdits({ ...edits, [`en|${r.key}`]: e.target.value })}
                  />
                </TableCell>
                <TableCell>
                  <Input
                    aria-label={t('cp.studio.tr.bnFor', { key: r.key })}
                    lang="bn"
                    disabled={!canEdit}
                    value={value('bn', r.key)}
                    onChange={(e) => setEdits({ ...edits, [`bn|${r.key}`]: e.target.value })}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
