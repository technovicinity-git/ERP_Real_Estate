// Built-in starter templates (P9-10): each one, applied to the selection of its preset, merges
// without errors or warnings, passes the Studio checks, and every role grant means something in
// that installation (no unknown keys, no globs that match nothing, nothing vendor-locked).
import { PRESET_DEFINITIONS } from '@nexus/control-contracts';
import {
  expandRoleTemplate,
  featureTree,
  indexTree,
  mergeMetadata,
  metadataPermissions,
  OverlayPackageSchema,
  resolveModules,
  roleTemplateIssues,
  selectionFrom,
  selectionToEnabled,
  studioChecks,
  touchedObjects,
} from '@nexus/core-metadata';
import { describe, expect, it } from 'vitest';

import { CATALOG_MANIFESTS } from '../../src/catalog/manifests.js';
import { BUILT_IN_TEMPLATES } from '../../src/studio/starter.js';

const tree = featureTree(CATALOG_MANIFESTS);

function presetModules(presetKey: string) {
  const preset = PRESET_DEFINITIONS.find((p) => p.key === presetKey);
  if (!preset || preset.keys === '*') throw new Error(`No preset ${presetKey}`);
  const index = indexTree(tree);
  // Every key a template preset names exists in this release (stale keys are dropped silently).
  for (const k of preset.keys) {
    if (!k.endsWith('.*')) expect(index.has(k), `${presetKey}: ${k}`).toBe(true);
  }
  const keys = preset.keys.flatMap((k) =>
    k.endsWith('.*') ? [...index.keys()].filter((x) => x.startsWith(k.slice(0, -1))) : [k],
  );
  return resolveModules(CATALOG_MANIFESTS, selectionToEnabled(selectionFrom(tree, keys)));
}

describe('built-in starter templates (P9-10)', () => {
  it('pairs each template with a preset and each template preset with a template', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      expect(PRESET_DEFINITIONS.find((p) => p.key === t.preset)?.starterTemplate).toBe(t.key);
    }
    for (const p of PRESET_DEFINITIONS.filter((x) => x.starterTemplate)) {
      expect(BUILT_IN_TEMPLATES.some((t) => t.key === p.starterTemplate)).toBe(true);
    }
  });

  it('names only features this release ships, in every preset', () => {
    const index = indexTree(tree);
    for (const p of PRESET_DEFINITIONS) {
      if (p.keys === '*') continue;
      for (const k of p.keys) {
        if (k.endsWith('.*')) continue;
        expect(index.has(k), `${p.key}: ${k}`).toBe(true);
      }
    }
  });

  it('every preset, and everything with any one feature off, merges without errors', () => {
    const index = indexTree(tree);
    const all = [...index.keys()];
    const selections: [string, string[]][] = [
      ...PRESET_DEFINITIONS.map((p): [string, string[]] => [
        p.key,
        p.keys === '*'
          ? all
          : p.keys.flatMap((k) =>
              k.endsWith('.*') ? all.filter((x) => x.startsWith(k.slice(0, -1))) : [k],
            ),
      ]),
      ...all
        .filter((k) => k.includes('.'))
        .map((off): [string, string[]] => [`all but ${off}`, all.filter((k) => k !== off)]),
    ];
    for (const [name, keys] of selections) {
      const modules = resolveModules(
        CATALOG_MANIFESTS,
        selectionToEnabled(selectionFrom(tree, keys)),
      );
      const { errors } = mergeMetadata(modules.baseMetadata(), null, { modules });
      expect(errors, name).toEqual([]);
    }
  });

  for (const t of BUILT_IN_TEMPLATES) {
    it(`${t.key}: merges cleanly on the ${t.preset} selection`, () => {
      const modules = presetModules(t.preset);
      const overlay = OverlayPackageSchema.parse({
        packageVersion: 1,
        requiresRuntime: '>=1.0.0 <2.0.0',
        operations: t.operations,
      });
      const merged = mergeMetadata(modules.baseMetadata(), overlay, { modules });
      expect(merged.errors).toEqual([]);
      expect(merged.warnings).toEqual([]);
      const touched = touchedObjects(t.operations);
      const checks = studioChecks(merged.metadata, { codeRefs: modules.codeRefs(), touched });
      expect(checks.filter((i) => i.level === 'error')).toEqual([]);

      const catalog = modules.catalog(metadataPermissions(merged.metadata));
      expect(roleTemplateIssues(merged.metadata.roleTemplates, catalog)).toEqual([]);
      expect(merged.metadata.roleTemplates.length).toBeGreaterThanOrEqual(6);
      for (const rt of merged.metadata.roleTemplates) {
        const granted = expandRoleTemplate(rt, catalog);
        expect(granted.length, rt.key).toBeGreaterThan(0);
        expect(granted.some((g) => g.key.startsWith('system.'))).toBe(false);
      }
      // Settings land as package values.
      expect(merged.metadata.settingValues['real_estate.late_fee_method']).toBe(
        'percent_per_month',
      );
    });
  }

  it('plot template: plots by default, blocks instead of buildings, flat details hidden', () => {
    const t = BUILT_IN_TEMPLATES.find((x) => x.key === 'plot_developer_bd')!;
    const modules = presetModules(t.preset);
    const overlay = OverlayPackageSchema.parse({
      packageVersion: 1,
      requiresRuntime: '>=1.0.0 <2.0.0',
      operations: t.operations,
    });
    const md = mergeMetadata(modules.baseMetadata(), overlay, { modules }).metadata;
    const unit = md.entities.find((e) => e.key === 'real_estate.unit')!;
    const field = (k: string) => unit.fields.find((f) => f.key === k)!;
    expect(field('unit_type').default).toBe('plot');
    expect(field('bedrooms').hidden).toBe(true);
    expect(field('building_id').label.en).toBe('Block');
    expect(unit.labelPlural?.en).toBe('Plots');
    expect(md.settingValues['real_estate.revenue_recognition']).toBe('on_registration');
    expect(md.roleTemplates.map((r) => r.key)).toContain('land_officer');
  });

  it('expands globs to exact keys, first grant wins, vendor-locked never granted', () => {
    const catalog = {
      entries: [
        { key: 'acc.voucher.read', vendorLocked: false },
        { key: 'acc.voucher.post', vendorLocked: false },
        { key: 'system.package.apply', vendorLocked: true },
      ],
    } as unknown as Parameters<typeof expandRoleTemplate>[1];
    const rt = {
      key: 'x_role',
      label: { en: 'X' },
      grants: [
        { key: 'acc.voucher.read', scope: 'own' as const },
        { key: 'acc.*', scope: 'all' as const },
        { key: 'system.*', scope: 'all' as const },
      ],
      fieldAccess: [],
    };
    expect(expandRoleTemplate(rt, catalog)).toEqual([
      { key: 'acc.voucher.read', scope: 'own' },
      { key: 'acc.voucher.post', scope: 'all' },
    ]);
    const issues = roleTemplateIssues(
      [
        {
          ...rt,
          grants: [
            { key: 'system.package.apply', scope: 'all' },
            { key: 'hr.*', scope: 'all' },
            { key: 'acc.nope', scope: 'all' },
          ],
        },
      ],
      catalog,
    );
    expect(issues.map((i) => [i.level, i.code])).toEqual([
      ['error', 'not_allowed'],
      ['warning', 'unknown_reference'],
      ['warning', 'unknown_reference'],
    ]);
  });
});
