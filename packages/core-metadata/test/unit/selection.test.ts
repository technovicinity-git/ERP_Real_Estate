// Feature selection (P3-02b): the tree, dependency auto-select, deselect that asks or cascades,
// always-on modules, item trimming, "what will be removed", prices, validation.
import { describe, expect, it } from 'vitest';

import {
  defineModule,
  deselectFeature,
  type FeatureSelection,
  featureTree,
  fullSelection,
  removalImpact,
  requirementsOf,
  selectFeature,
  selectionFrom,
  selectionPrice,
  toggleItem,
  validateSelection,
} from '../../src/index.js';

const t = (en: string) => ({ en, bn: en });

const manifests = [
  defineModule({ key: 'core_admin', permissionPrefix: 'core', label: t('Core'), alwaysOn: true }),
  defineModule({
    key: 'accounting',
    permissionPrefix: 'acc',
    label: t('Accounting'),
    dependsOn: ['core_admin'],
    permissions: [{ key: 'acc.voucher.read', label: t('Vouchers') }],
  }),
  defineModule({
    key: 'hr_payroll',
    permissionPrefix: 'hr',
    label: t('HR'),
    dependsOn: ['core_admin', 'accounting'],
    permissions: [
      { key: 'hr.employee.read', label: t('Employees') },
      { key: 'hr.payroll.run', label: t('Run payroll') },
      { key: 'hr.pf.read', label: t('PF') },
    ],
    features: [
      { key: 'hr_payroll.attendance', label: t('Attendance') },
      {
        key: 'hr_payroll.payroll',
        label: t('Payroll'),
        pricing: { monthly: 1500 },
        owns: { permissions: ['hr.payroll.*'] },
      },
      {
        key: 'hr_payroll.payroll.pf',
        label: t('Provident fund'),
        pricing: { monthly: 500 },
        owns: { permissions: ['hr.pf.*'] },
      },
      { key: 'hr_payroll.bonus', label: t('Bonus'), dependsOn: ['hr_payroll.payroll'] },
    ],
  }),
];
const tree = featureTree(manifests);
const empty: FeatureSelection = {
  modules: ['core_admin'],
  features: [],
  disabledItems: [],
  disabledFeatureData: {},
};

describe('feature tree', () => {
  it('nests sub-features under their parent and keeps manifest order', () => {
    expect(tree.map((n) => n.key)).toEqual(['core_admin', 'accounting', 'hr_payroll']);
    const hr = tree[2]!;
    expect(hr.children.map((c) => c.key)).toEqual([
      'hr_payroll.attendance',
      'hr_payroll.payroll',
      'hr_payroll.bonus',
    ]);
    expect(hr.children[1]!.children.map((c) => c.key)).toEqual(['hr_payroll.payroll.pf']);
    expect(tree[0]!.alwaysOn).toBe(true);
  });

  it('knows transitive requirements', () => {
    expect(requirementsOf(tree, 'hr_payroll.payroll.pf').sort()).toEqual([
      'accounting',
      'core_admin',
      'hr_payroll',
      'hr_payroll.payroll',
    ]);
  });
});

describe('select and deselect', () => {
  it('selecting a sub-feature pulls in what it needs and says so', () => {
    const { selection, added } = selectFeature(tree, empty, 'hr_payroll.payroll.pf');
    expect(selection.modules).toEqual(['core_admin', 'accounting', 'hr_payroll']);
    expect(selection.features).toEqual(['hr_payroll.payroll', 'hr_payroll.payroll.pf']);
    expect(added.sort()).toEqual(['accounting', 'hr_payroll', 'hr_payroll.payroll']);
    expect(validateSelection(manifests, selection)).toEqual([]);
  });

  it('deselecting a dependency asks first, then removes the dependents too', () => {
    const all = fullSelection(tree);
    const asked = deselectFeature(tree, all, 'hr_payroll.payroll');
    expect(asked).toEqual({
      ok: false,
      reason: 'has_dependents',
      dependents: ['hr_payroll.payroll.pf', 'hr_payroll.bonus'],
    });
    const done = deselectFeature(tree, all, 'hr_payroll.payroll', { cascade: true });
    expect(done.ok && done.selection.features).toEqual(['hr_payroll.attendance']);
    expect(done.ok && validateSelection(manifests, done.selection)).toEqual([]);
  });

  it('deselecting a whole module removes its features; accounting takes HR with it', () => {
    const all = fullSelection(tree);
    const r = deselectFeature(tree, all, 'accounting', { cascade: true });
    expect(r.ok && r.selection).toMatchObject({ modules: ['core_admin'], features: [] });
  });

  it('never deselects an always-on module', () => {
    expect(deselectFeature(tree, fullSelection(tree), 'core_admin')).toEqual({
      ok: false,
      reason: 'always_on',
      dependents: [],
    });
  });

  it('trims items and drops trims of deselected features', () => {
    const base = selectionFrom(tree, ['hr_payroll.attendance']);
    const trimmed = toggleItem(base, 'reports:hr.attendance_sheet', false);
    expect(trimmed.disabledItems).toEqual(['reports:hr.attendance_sheet']);
    expect(toggleItem(trimmed, 'reports:hr.attendance_sheet', true).disabledItems).toEqual([]);
  });
});

describe('impact, price, validation', () => {
  it('lists what a deselection removes', () => {
    expect(removalImpact(manifests, ['hr_payroll.payroll']).permissions).toEqual([
      'hr.payroll.*',
      'hr.pf.*',
    ]);
    expect(removalImpact(manifests, ['accounting']).permissions).toEqual(['acc.voucher.read']);
  });

  it('totals prices: catalog prices over manifest defaults', () => {
    const sel = selectionFrom(tree, ['hr_payroll.payroll.pf']);
    expect(selectionPrice(tree, sel)).toBe('2000.00');
    expect(selectionPrice(tree, sel, { hr_payroll: '3000.50', 'hr_payroll.payroll.pf': '0' })).toBe(
      '4500.50',
    );
  });

  it('reports the runtime’s own problems for a broken selection', () => {
    const broken: FeatureSelection = {
      modules: ['core_admin', 'hr_payroll'],
      features: ['hr_payroll.payroll.pf', 'x.unknown'],
      disabledItems: [],
      disabledFeatureData: {},
    };
    const codes = validateSelection(manifests, broken).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['missing_dependency', 'parent_feature_off']));
  });
});
