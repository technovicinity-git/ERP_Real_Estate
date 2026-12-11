// Studio helpers (P3-09..P3-11): the checks that run after the merge in the control plane, the
// visual rule builder ⇄ JSONLogic round trip, field paths for the report tree and sample data.
import { describe, expect, it } from 'vitest';

import {
  defineModule,
  describeRule,
  evaluateCondition,
  exprFromRule,
  fieldPaths,
  mergeMetadata,
  type OverlayPackage,
  OverlayPackageSchema,
  resolveModules,
  ruleFromExpr,
  type RuleGroup,
  sampleRecords,
  studioChecks,
  touchedObjects,
} from '../../src/index.js';
import { RE_LICENSE, realEstate } from '../fixtures/runtime.js';

const withCode = defineModule({
  ...realEstate,
  components: [{ key: 're.UnitPicker', label: { en: 'Unit picker' }, entity: 'real_estate.unit' }],
  hooks: [
    { key: 'real_estate.unit.reserve', label: { en: 'Reserve' }, entity: 'real_estate.unit' },
  ],
});
const modules = resolveModules([withCode], RE_LICENSE);
const pkg = (operations: unknown[]): OverlayPackage =>
  OverlayPackageSchema.parse({ packageVersion: 1, requiresRuntime: '>=1.0.0', operations });
const check = (operations: unknown[]) => {
  const merged = mergeMetadata(modules.baseMetadata(), pkg(operations), { modules });
  expect(merged.errors).toEqual([]);
  return studioChecks(merged.metadata, {
    codeRefs: modules.codeRefs(),
    touched: touchedObjects(operations as Record<string, unknown>[]),
  });
};
const t = (en: string, bn?: string) => (bn ? { en, bn } : { en });

const form = (items: unknown[], mode = ['create', 'edit']) => ({
  op: 'putForm',
  form: {
    key: 'unit.studio',
    entity: 'real_estate.unit',
    label: t('Unit', 'ইউনিট'),
    mode,
    layout: {
      tabs: [{ key: 'main', label: t('Main', 'মূল'), sections: [{ key: 's', columns: 2, items }] }],
    },
  },
});

describe('studioChecks', () => {
  it('lists the declared components and hooks of active modules', () => {
    expect(modules.codeRefs().components.map((c) => c.key)).toEqual(['re.UnitPicker']);
    expect(modules.codeRefs().hooks[0]).toMatchObject({ module: 'real_estate' });
  });

  it('a create form must place every required field; edit-only forms need not', () => {
    const issues = check([form([{ field: 'code' }])]);
    expect(issues.map((i) => i.path)).toEqual(['forms.unit.studio.fields.project_id']);
    expect(check([form([{ field: 'code' }], ['edit'])])).toEqual([]);
  });

  it('refuses unknown components and hooks, accepts declared ones', () => {
    const ok = check([
      form([{ field: 'code' }, { field: 'project_id' }, { component: 're.UnitPicker' }]),
    ]);
    expect(ok).toEqual([]);
    const bad = check([
      form([{ field: 'code' }, { field: 'project_id' }, { component: 're.Nope' }]),
    ]);
    expect(bad[0]).toMatchObject({ level: 'error', code: 'unknown_reference' });
    const automation = (hook: string) => ({
      op: 'putAutomation',
      automation: {
        key: 'unit.hook',
        enabled: true,
        trigger: { type: 'record', entity: 'real_estate.unit', on: 'create' },
        actions: [{ type: 'run_hook', hook }],
      },
    });
    expect(check([automation('real_estate.unit.reserve')])).toEqual([]);
    expect(check([automation('real_estate.unit.sell')])[0]?.message).toMatch(/No registered hook/);
  });

  it('rejects a role name used as an approver', () => {
    const wf = (approver: string) => [
      {
        op: 'putRoleTemplate',
        roleTemplate: {
          key: 'sales_manager',
          label: t('Sales manager', 'বিক্রয় ব্যবস্থাপক'),
          grants: [{ key: 're.unit.read' }],
        },
      },
      {
        op: 'putWorkflow',
        workflow: {
          key: 'unit.flow',
          entity: 'real_estate.unit',
          stateField: 'status',
          initial: 'draft',
          states: [
            { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
            {
              key: 'done',
              label: t('Done', 'সম্পন্ন'),
              color: 'success',
              editable: false,
              final: true,
            },
          ],
          transitions: [
            {
              key: 'finish',
              from: ['draft'],
              to: 'done',
              label: t('Finish', 'শেষ'),
              approval: {
                steps: [
                  {
                    name: t('Check'),
                    rule: 'any',
                    approvers: [{ type: 'permission', value: approver }],
                  },
                ],
              },
            },
          ],
        },
      },
    ];
    // Role names fail the permission-key shape already; a 3-part role key is caught here.
    expect(
      OverlayPackageSchema.safeParse({
        packageVersion: 1,
        requiresRuntime: '>=1.0.0',
        operations: wf('sales_manager'),
      }).success,
    ).toBe(false);
    expect(check(wf('re.unit.write'))).toEqual([]);
    expect(check(wf('re.unit.sales_manager'))[0]?.message).toMatch(/names a role/);
  });

  it('report columns: unknown paths and sums of text are errors', () => {
    const report = (expr: string) => ({
      op: 'putReport',
      report: {
        key: 're.check',
        label: t('Check', 'যাচাই'),
        category: 'inventory',
        source: { entity: 'real_estate.unit' },
        columns: [{ key: 'c', expr, label: t('C', 'সি') }],
      },
    });
    expect(check([report('sum(area_sft)')])).toEqual([]);
    expect(check([report('project_id.name')])).toEqual([]);
    expect(check([report('sum(code)')])[0]?.message).toMatch(/not a number/);
    expect(check([report('nope')])[0]).toMatchObject({ code: 'unknown_field' });
  });

  it('warns about missing Bangla labels only on objects the draft touches', () => {
    const issues = check([
      {
        op: 'putReport',
        report: {
          key: 're.en_only',
          label: t('English only'),
          category: 'inventory',
          source: { entity: 'real_estate.unit' },
          columns: [{ key: 'c', expr: 'code', label: t('Code') }],
        },
      },
    ]);
    expect(issues.map((i) => `${i.level}:${i.path}`)).toEqual([
      'warning:reports.re.en_only.label',
      'warning:reports.re.en_only.columns.0',
    ]);
  });
});

describe('rule builder', () => {
  const rule: RuleGroup = {
    kind: 'group',
    match: 'all',
    items: [
      { kind: 'condition', field: 'unit_type', op: 'eq', value: 'plot' },
      {
        kind: 'group',
        match: 'any',
        items: [
          { kind: 'condition', field: 'area_sft', op: 'gt', value: 1000 },
          { kind: 'condition', field: 'code', op: 'empty' },
        ],
      },
    ],
  };

  it('round-trips through JSONLogic and evaluates with the runtime evaluator', () => {
    const expr = exprFromRule(rule)!;
    expect(expr).toEqual({
      and: [
        { '==': [{ var: 'unit_type' }, 'plot'] },
        { or: [{ '>': [{ var: 'area_sft' }, 1000] }, { '!': { var: 'code' } }] },
      ],
    });
    expect(ruleFromExpr(expr)).toEqual(rule);
    expect(evaluateCondition(expr, { unit_type: 'plot', area_sft: 1200, code: 'A' })).toBe(true);
    expect(evaluateCondition(expr, { unit_type: 'plot', area_sft: 800, code: 'A' })).toBe(false);
    expect(describeRule(rule)).toBe('unit_type = plot and (area_sft > 1000 or code is empty)');
  });

  it('a single condition stays unwrapped; deeper nesting or formulas are not shown', () => {
    const one: RuleGroup = { kind: 'group', match: 'all', items: [rule.items[0]!] };
    expect(exprFromRule(one)).toEqual({ '==': [{ var: 'unit_type' }, 'plot'] });
    expect(ruleFromExpr({ '==': [{ var: 'unit_type' }, 'plot'] })).toEqual(one);
    expect(ruleFromExpr({ and: [{ or: [{ and: [{ '!': { var: 'a' } }] }] }] })).toBeNull();
    expect(ruleFromExpr({ '>': [{ '*': [{ var: 'a' }, 2] }, 3] })).toBeNull();
    expect(exprFromRule({ kind: 'group', match: 'any', items: [] })).toBeNull();
  });
});

describe('fieldPaths and sample data', () => {
  it('walks lookups for the report tree', () => {
    const paths = fieldPaths(modules.baseMetadata().entities, 'real_estate.unit').map(
      (p) => p.path,
    );
    expect(paths).toContain('project_id.name');
    expect(paths).toContain('code');
  });

  it('sample records are deterministic, typed and lookups line up', () => {
    const unit = modules.baseMetadata().entities.find((e) => e.key === 'real_estate.unit')!;
    const a = sampleRecords(unit, 3);
    expect(sampleRecords(unit, 3)).toEqual(a);
    expect(a).toHaveLength(3);
    expect(typeof a[0]!['code']).toBe('string');
    const project = modules.baseMetadata().entities.find((e) => e.key === 'real_estate.project')!;
    const projects = sampleRecords(project, 3).map((p) => p['id']);
    expect(projects).toContain(a[0]!['project_id']);
  });
});
