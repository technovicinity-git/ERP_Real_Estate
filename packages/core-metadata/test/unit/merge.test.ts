// Overlay merge (P2-04 AC): snapshot of the effective metadata for a valid package, stable
// hashing, licensing (step 3) and readable errors for invalid overlays.
import { describe, expect, it } from 'vitest';

import {
  canonicalJson,
  type EffectiveMetadata,
  mergeMetadata,
  metadataHash,
  type OverlayPackage,
  OverlayPackageSchema,
  resolveModules,
  rootVars,
} from '../../src/index.js';
import { RE_LICENSE, realEstate, validOverlay } from '../fixtures/runtime.js';
import { overlayPackage as shapeOnlyOverlay } from '../fixtures/samples.js';

const modules = resolveModules([realEstate], RE_LICENSE);
const base = modules.baseMetadata();
const merge = (overlay: OverlayPackage | null, set = modules) =>
  mergeMetadata(set.baseMetadata(), overlay, { modules: set });
const pkg = (operations: unknown[]): OverlayPackage =>
  OverlayPackageSchema.parse({ packageVersion: 1, requiresRuntime: '>=1.0.0', operations });

/** A compact, reviewable picture of effective metadata for snapshots. */
function digest(md: EffectiveMetadata) {
  return {
    entities: Object.fromEntries(
      md.entities.map((e) => [
        e.key,
        e.fields.map(
          (f) =>
            `${f.key}:${f.type}:${f.storage}${f.hidden === true ? ':hidden' : ''}${f.required === true ? ':required' : f.required ? ':required-if' : ''}`,
        ),
      ]),
    ),
    forms: md.forms.map((f) => f.key),
    views: md.views.map((v) => `${v.key}→${v.columns.map((c) => c.field).join(',')}`),
    reports: md.reports.map((r) => r.key),
    dashboards: md.dashboards.map((d) => `${d.key}[${d.widgets.map((w) => w.key).join(',')}]`),
    menu: md.menu.groups.map((g) => `${g.key}: ${g.items.map((i) => i.key).join(', ')}`),
    settingValues: md.settingValues,
    translations: md.translations,
    archivedFields: Object.fromEntries(
      Object.entries(md.archivedFields).map(([k, v]) => [k, v.map((f) => f.key)]),
    ),
    packageVersion: md.packageVersion,
  };
}

describe('base metadata alone', () => {
  it('is valid', () => {
    const { errors, warnings } = merge(null);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

describe('a valid overlay', () => {
  const result = merge(validOverlay);

  it('merges without problems', () => {
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('matches the snapshot', () => {
    expect(digest(result.metadata)).toMatchSnapshot();
  });

  it('never changes the base it was given', () => {
    const before = canonicalJson(base);
    mergeMetadata(base, validOverlay, { modules });
    expect(canonicalJson(base)).toBe(before);
  });

  it('applies put* as insert-or-replace and keeps operation order', () => {
    const md = merge(
      pkg([
        {
          op: 'putView',
          view: {
            key: 'unit.list',
            entity: 'real_estate.unit',
            type: 'table',
            columns: [{ field: 'code' }],
          },
        },
        {
          op: 'patchField',
          entity: 'real_estate.unit',
          field: 'facing',
          patch: {
            label: { en: 'Facing side' },
            options: [{ value: 'east', label: { en: 'East' } }],
          },
        },
      ]),
    ).metadata;
    expect(md.views.filter((v) => v.key === 'unit.list')).toHaveLength(1);
    expect(md.views[0]!.columns).toEqual([{ field: 'code' }]);
    const facing = md.entities[1]!.fields.find((f) => f.key === 'facing')!;
    // Objects merge deeply; arrays replace.
    expect(facing.label).toEqual({ en: 'Facing side', bn: 'মুখ' });
    expect(facing.options).toEqual([{ value: 'east', label: { en: 'East' } }]);
  });
});

describe('hashing', () => {
  it('is stable, ignores key order, and changes with the content', async () => {
    const a = await metadataHash(merge(validOverlay).metadata);
    const b = await metadataHash(merge(validOverlay).metadata);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(await metadataHash({ x: 1, y: [1, { b: 2, a: 1 }] })).toBe(
      await metadataHash({ y: [1, { a: 1, b: 2 }], x: 1 }),
    );
    const changed = pkg([
      ...validOverlay.operations,
      { op: 'hideReport', key: 're.units_by_type' },
    ]);
    expect(await metadataHash(merge(changed).metadata)).not.toBe(a);
  });
});

describe('licensing (step 3)', () => {
  const noRental = resolveModules([realEstate], { modules: ['real_estate'], features: [] });

  it('skips operations on unlicensed features and reports them as warnings', () => {
    const result = merge(
      pkg([
        {
          op: 'patchField',
          entity: 'real_estate.unit',
          field: 'monthly_rent',
          patch: { required: true },
        },
        { op: 'hideMenuItem', key: 're.leases' },
      ]),
      noRental,
    );
    // monthly_rent is gone with the feature; patching it is an error only when it never existed.
    expect(result.errors.map((e) => e.code)).toEqual(['unknown_field']);
    expect(result.warnings.map((w) => w.code)).toEqual(['unlicensed']);
    expect(result.metadata.menu.groups[0]!.items.map((i) => i.key)).toEqual(['re.units']);
  });

  it('can never enable anything: a package cannot bring back a deselected entity', () => {
    const noRe = resolveModules([realEstate], { modules: [], features: [] });
    const result = merge(
      pkg([{ op: 'hideField', entity: 'real_estate.unit', field: 'facing' }]),
      noRe,
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'unlicensed',
        message: 'Skipped: entity "real_estate.unit" is not licensed',
      }),
    ]);
    expect(result.metadata.entities).toEqual([]);
  });
});

describe('invalid overlays produce readable errors', () => {
  const codes = (ops: unknown[]) =>
    merge(pkg(ops)).errors.map((e) => `${e.code} @ ${e.path}: ${e.message}`);

  it('the shape-only sample package lists every broken reference', () => {
    const result = merge(OverlayPackageSchema.parse(shapeOnlyOverlay));
    expect(result.errors.map((e) => `${e.code} @ ${e.path}: ${e.message}`)).toMatchSnapshot();
  });

  it('base fields: custom fields go to cf; base fields are hidden, never archived', () => {
    expect(
      codes([
        {
          op: 'addField',
          entity: 'real_estate.unit',
          field: { key: 'tower', type: 'text', storage: 'column', label: { en: 'Tower' } },
        },
        { op: 'archiveField', entity: 'real_estate.unit', field: 'code' },
        {
          op: 'addField',
          entity: 'real_estate.unit',
          field: { key: 'code', type: 'text', storage: 'cf', label: { en: 'x' } },
        },
      ]),
    ).toEqual([
      'not_allowed @ entities.real_estate.unit.fields.tower.storage: Custom fields on a base entity are stored in cf (storage: "cf")',
      'not_allowed @ entities.real_estate.unit.fields.code: Base fields can only be hidden, not archived',
      'duplicate_key @ entities.real_estate.unit.fields.code: real_estate.unit already has a field "code"',
    ]);
  });

  it('references across definitions are checked', () => {
    expect(
      codes([
        {
          op: 'putForm',
          form: {
            key: 'unit.quick',
            entity: 'real_estate.unit',
            mode: ['create'],
            layout: {
              tabs: [
                {
                  key: 'm',
                  label: { en: 'M' },
                  sections: [{ key: 's', columns: 1, items: [{ field: 'nope' }] }],
                },
              ],
            },
          },
        },
        {
          op: 'putReport',
          report: {
            key: 'x.r',
            label: { en: 'R' },
            category: 'x',
            source: { entity: 'real_estate.flat' },
            columns: [{ key: 'a', expr: 'a', label: { en: 'A' } }],
          },
        },
        {
          op: 'patchField',
          entity: 'real_estate.unit',
          field: 'facing',
          patch: { required: { '==': [{ var: 'tower_name' }, 'A'] } },
        },
      ]),
    ).toEqual([
      // While applying: the report's entity doesn't exist (and isn't merely unlicensed).
      'unknown_entity @ entities.real_estate.flat: No entity "real_estate.flat"',
      // Validating the result:
      'unresolved_variable @ entities.real_estate.unit.fields.facing.required: Variable "tower_name" is not a field of real_estate.unit (nor parent/user/company/settings/today)',
      'unknown_reference @ forms.unit.quick.tabs.m.s.items.0: real_estate.unit has no field "nope"',
    ]);
  });

  it('automations may use module facts (facts.*); other metadata may not', () => {
    const automation = (key: string, v: string) => ({
      op: 'putAutomation',
      automation: {
        key,
        enabled: true,
        trigger: { type: 'record', entity: 'real_estate.unit', on: 'update' },
        condition: { '!!': [{ var: v }] },
        actions: [{ type: 'set_field', field: 'facing', value: 'north' }],
      },
    });
    expect(
      codes([
        automation('x.ok', 'facts.customerPhone'),
        automation('x.bad', 'customerPhone'),
        {
          op: 'patchField',
          entity: 'real_estate.unit',
          field: 'facing',
          patch: { required: { '==': [{ var: 'facts.customerPhone' }, 'x'] } },
        },
      ]),
    ).toEqual([
      'unresolved_variable @ entities.real_estate.unit.fields.facing.required: Variable "facts.customerPhone" is not a field of real_estate.unit (nor parent/user/company/settings/today)',
      'unresolved_variable @ automations.x.bad.condition: Variable "customerPhone" is not a field of real_estate.unit (nor parent/user/company/settings/today)',
    ]);
  });

  it('settings values are type-checked; unknown keys are refused', () => {
    expect(
      codes([
        { op: 'setSetting', key: 'real_estate.late_fee_grace_days', value: 90 },
        { op: 'setSetting', key: 'real_estate.nope', value: 1 },
      ]),
    ).toEqual([
      'invalid @ settings.real_estate.late_fee_grace_days: Must be at most 60',
      'unknown_key @ settings.real_estate.nope: No settings "real_estate.nope"',
    ]);
  });

  it('a patch that breaks a schema rule is reported with its path', () => {
    expect(
      codes([{ op: 'patchEntity', entity: 'real_estate.unit', patch: { titleField: 'missing' } }]),
    ).toEqual(['invalid @ entities.real_estate.unit.titleField: No field "missing"']);
  });
});

describe('rootVars', () => {
  it('skips item-relative variables inside map/filter/reduce bodies', () => {
    expect(
      rootVars({
        '+': [
          { var: 'a' },
          {
            reduce: [
              { var: 'lines' },
              { '+': [{ var: 'current.amount' }, { var: 'accumulator' }] },
              0,
            ],
          },
          { map: [{ var: 'items' }, { var: 'qty' }] },
        ],
      }),
    ).toEqual(['a', 'lines', 'items']);
  });
});
