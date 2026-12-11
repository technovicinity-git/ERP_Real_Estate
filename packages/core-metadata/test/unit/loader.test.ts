// Module + feature loader (P2-03): dependency order and checks, modes of modules/features/items,
// what disappears when something is deselected, read-only data modes and single trimmed items.
import { describe, expect, it } from 'vitest';

import {
  defineModule,
  type EntityDefinitionInput,
  type ModuleManifestInput,
  ModuleResolutionError,
  resolveModules,
} from '../../src/index.js';

const t = (en: string) => ({ en, bn: en });

const core = defineModule({
  key: 'core_admin',
  permissionPrefix: 'core',
  label: t('Core'),
  alwaysOn: true,
  permissions: [{ key: 'core.user.read', label: t('Users') }],
});
const accounting = defineModule({
  key: 'accounting',
  permissionPrefix: 'acc',
  label: t('Accounting'),
  dependsOn: ['core_admin'],
  permissions: [{ key: 'acc.voucher.read', label: t('Vouchers') }],
});

const employee = {
  key: 'hr_payroll.employee',
  module: 'hr_payroll',
  table: 'hr_employees',
  label: t('Employee'),
  labelPlural: t('Employees'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  permissionsKey: 'hr.employee',
  fields: [
    { key: 'name', type: 'text', label: t('Name'), storage: 'column' },
    {
      key: 'gross',
      type: 'money',
      label: t('Gross'),
      storage: 'column',
      fieldGroup: 'payroll',
    },
    { key: 'pf_member', type: 'boolean', label: t('PF'), storage: 'column', fieldGroup: 'pf' },
  ],
} satisfies EntityDefinitionInput;

const attendance = {
  ...employee,
  key: 'hr_payroll.attendance',
  table: 'hr_attendance',
  permissionsKey: 'hr.attendance',
  titleField: 'day',
  fields: [{ key: 'day', type: 'date', label: t('Day'), storage: 'column' }],
} satisfies EntityDefinitionInput;

const hrInput: ModuleManifestInput = {
  key: 'hr_payroll',
  permissionPrefix: 'hr',
  label: t('HR'),
  dependsOn: ['core_admin', 'accounting'],
  routePrefix: '/hr',
  features: [
    {
      key: 'hr_payroll.attendance',
      label: t('Attendance'),
      owns: {
        entities: ['hr_payroll.attendance'],
        menus: ['hr.attendance'],
        routes: ['/hr/attendance*'],
      },
    },
    {
      key: 'hr_payroll.payroll',
      label: t('Payroll'),
      owns: {
        fieldGroups: { 'hr_payroll.employee': ['payroll'] },
        reports: ['hr.salary_sheet'],
        settings: ['hr_payroll.payroll.*'],
        routes: ['/hr/payroll*'],
      },
    },
    {
      key: 'hr_payroll.payroll.pf',
      label: t('PF'),
      dependsOn: ['hr_payroll.payroll'],
      owns: { fieldGroups: { 'hr_payroll.employee': ['pf'] }, permissions: ['hr.pf.*'] },
    },
  ],
  permissions: [
    { key: 'hr.employee.read', label: t('View') },
    { key: 'hr.employee.create', label: t('Create') },
    { key: 'hr.attendance.read', label: t('View') },
    { key: 'hr.attendance.create', label: t('Create') },
    { key: 'hr.attendance.export', label: t('Export') },
    { key: 'hr.pf.read', label: t('PF') },
    { key: 'menu.hr.employees', label: t('Menu') },
    { key: 'menu.hr.attendance', label: t('Menu') },
  ],
  metadata: {
    entities: [employee, attendance],
    forms: [
      {
        key: 'employee.default',
        entity: 'hr_payroll.employee',
        mode: ['create', 'edit', 'view'],
        layout: {
          tabs: [
            {
              key: 'main',
              label: t('Main'),
              sections: [
                {
                  key: 's',
                  columns: 2,
                  items: [{ field: 'name' }, { field: 'gross' }],
                },
              ],
            },
            {
              key: 'pf',
              label: t('Provident fund'),
              sections: [{ key: 'p', columns: 2, items: [{ field: 'pf_member' }] }],
            },
          ],
        },
      },
    ],
    views: [
      {
        key: 'employee.list',
        entity: 'hr_payroll.employee',
        type: 'table',
        columns: [{ field: 'name' }, { field: 'gross' }],
      },
    ],
    reports: [
      {
        key: 'hr.employee_list',
        label: t('Employees'),
        category: 'hr',
        source: { entity: 'hr_payroll.employee' },
        columns: [{ key: 'name', expr: 'name', label: t('Name') }],
      },
      {
        key: 'hr.salary_sheet',
        label: t('Salary'),
        category: 'hr',
        source: { entity: 'hr_payroll.employee' },
        columns: [{ key: 'gross', expr: 'gross', label: t('Gross') }],
      },
    ],
    menus: [
      {
        key: 'hr',
        label: t('HR'),
        items: [
          { key: 'hr.employees', label: t('Employees'), path: '/e/hr_payroll/employee' },
          { key: 'hr.attendance', label: t('Attendance'), path: '/e/hr_payroll/attendance' },
        ],
      },
    ],
    settings: [
      {
        key: 'hr_payroll.payroll.basic_percent',
        type: 'percent',
        label: t('Basic %'),
        default: 60,
      },
    ],
  },
};
const hr = defineModule(hrInput);
const ALL = [hr, accounting, core];
const everything = {
  modules: ['core_admin', 'accounting', 'hr_payroll'],
  features: ['hr_payroll.attendance', 'hr_payroll.payroll', 'hr_payroll.payroll.pf'],
};

const issuesOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ModuleResolutionError) return error.issues.map((i) => i.code);
    throw error;
  }
  return [];
};

describe('dependency order and selection checks', () => {
  it('orders dependencies first, always-on modules leading', () => {
    const set = resolveModules(ALL, everything);
    expect(set.manifests.map((m) => m.key)).toEqual(['core_admin', 'accounting', 'hr_payroll']);
    expect(set.warnings).toEqual([]);
  });

  it('refuses a module whose hard dependency is off', () => {
    expect(issuesOf(() => resolveModules(ALL, { modules: ['hr_payroll'], features: [] }))).toEqual([
      'missing_dependency',
    ]);
  });

  it('refuses a dependency cycle and an unknown dependency', () => {
    const a = defineModule({ key: 'a', permissionPrefix: 'a', label: t('A'), dependsOn: ['b'] });
    const b = defineModule({ key: 'b', permissionPrefix: 'b', label: t('B'), dependsOn: ['a'] });
    const c = defineModule({ key: 'c', permissionPrefix: 'c', label: t('C'), dependsOn: ['zz'] });
    const codes = issuesOf(() => resolveModules([a, b, c], { modules: [], features: [] }));
    expect(codes).toContain('dependency_cycle');
    expect(codes).toContain('unknown_dependency');
  });

  it('refuses a sub-feature without its parent, and a feature without its module', () => {
    expect(
      issuesOf(() => resolveModules(ALL, { ...everything, features: ['hr_payroll.payroll.pf'] })),
    ).toEqual(expect.arrayContaining(['parent_feature_off', 'missing_dependency']));
    expect(
      issuesOf(() =>
        resolveModules(ALL, { modules: ['accounting'], features: ['hr_payroll.attendance'] }),
      ),
    ).toEqual(['feature_without_module']);
  });

  it('refuses conflicting features', () => {
    const m = defineModule({
      key: 'm',
      permissionPrefix: 'm',
      label: t('M'),
      features: [
        { key: 'm.cash', label: t('Cash'), conflictsWith: ['m.accrual'] },
        { key: 'm.accrual', label: t('Accrual') },
      ],
    });
    expect(
      issuesOf(() => resolveModules([m], { modules: ['m'], features: ['m.cash', 'm.accrual'] })),
    ).toEqual(['feature_conflict']);
  });

  it('warns (does not fail) about license entries this runtime does not ship', () => {
    const set = resolveModules(ALL, { ...everything, modules: [...everything.modules, 'fleet'] });
    expect(set.warnings.map((w) => w.code)).toEqual(['unknown_module']);
  });
});

describe('deselected HRM: absent everywhere', () => {
  const set = resolveModules(ALL, { modules: ['core_admin', 'accounting'], features: [] });

  it('loads no code, runs no migrations', () => {
    expect(set.moduleMode('hr_payroll')).toBe('off');
    expect(set.loaded.map((m) => m.key)).not.toContain('hr_payroll');
    expect(set.migrating.map((m) => m.key)).toEqual(['core_admin', 'accounting']);
    expect(set.hasModule('hr_payroll')).toBe(false);
  });

  it('has no permissions, entities, menus, reports or settings', () => {
    const catalog = set.catalog();
    expect(catalog.entries.filter((e) => e.module === 'hr_payroll')).toEqual([]);
    const md = set.baseMetadata();
    expect(md.entities).toEqual([]);
    expect(md.menu.groups).toEqual([]);
    expect(md.reports).toEqual([]);
    expect(md.settings).toEqual([]);
  });

  it('its routes answer "not licensed"', () => {
    expect(set.routeMode('/hr/employees')).toBe('off');
    expect(set.routeMode('/hr')).toBe('off');
    expect(set.routeMode('/accounting/vouchers')).toBeNull();
  });
});

describe('features', () => {
  it('deselecting payroll removes its fields, reports, settings and routes — and PF with it', () => {
    const set = resolveModules(ALL, {
      modules: everything.modules,
      features: ['hr_payroll.attendance'],
    });
    expect(set.featureMode('hr_payroll.payroll.pf')).toBe('off');
    const md = set.baseMetadata();
    const emp = md.entities.find((e) => e.key === 'hr_payroll.employee')!;
    expect(emp.fields.map((f) => f.key)).toEqual(['name']);
    expect(md.forms[0]!.layout.tabs[0]!.sections[0]!.items).toEqual([{ field: 'name' }]);
    // The payroll-only tab had nothing left: it goes (an empty section would be invalid).
    expect(md.forms[0]!.layout.tabs.map((tab) => tab.key)).toEqual(['main']);
    expect(md.views[0]!.columns).toEqual([{ field: 'name' }]);
    expect(md.reports.map((r) => r.key)).toEqual(['hr.employee_list']);
    expect(md.settings).toEqual([]);
    expect(set.routeMode('/hr/payroll/runs')).toBe('off');
    expect(set.routeMode('/hr/employees')).toBe('active');
    expect(set.catalog().has('hr.pf.read')).toBe(false);
  });

  it('a sub-feature off keeps its parent: PF fields go, payroll stays', () => {
    const set = resolveModules(ALL, {
      modules: everything.modules,
      features: ['hr_payroll.attendance', 'hr_payroll.payroll'],
    });
    const emp = set.baseMetadata().entities.find((e) => e.key === 'hr_payroll.employee')!;
    expect(emp.fields.map((f) => f.key)).toEqual(['name', 'gross']);
  });

  it('a feature disabled with data → read-only: data visible, nothing new', () => {
    const set = resolveModules(ALL, {
      modules: everything.modules,
      features: ['hr_payroll.payroll'],
      dataModes: { 'hr_payroll.attendance': 'readonly' },
    });
    expect(set.featureMode('hr_payroll.attendance')).toBe('readonly');
    const md = set.baseMetadata();
    expect(md.entities.map((e) => e.key)).toContain('hr_payroll.attendance');
    expect(md.readonly).toEqual(
      expect.arrayContaining(['entities:hr_payroll.attendance', 'menus:hr.attendance']),
    );
    const catalog = set.catalog();
    expect(catalog.has('hr.attendance.read')).toBe(true);
    expect(catalog.has('hr.attendance.export')).toBe(true);
    expect(catalog.has('hr.attendance.create')).toBe(false);
    expect(set.routeMode('/hr/attendance/import')).toBe('readonly');
    // The module still migrates: its tables (and the data) stay.
    expect(set.migrating.map((m) => m.key)).toContain('hr_payroll');
  });

  it('a feature disabled with data → hidden: kept in the database, shown nowhere', () => {
    const set = resolveModules(ALL, {
      modules: everything.modules,
      features: [],
      dataModes: { 'hr_payroll.attendance': 'hidden' },
    });
    expect(set.baseMetadata().entities.map((e) => e.key)).toEqual(['hr_payroll.employee']);
    expect(set.catalog().has('hr.attendance.read')).toBe(false);
  });

  it('a whole module deselected with data → read-only throughout', () => {
    const set = resolveModules(ALL, {
      modules: ['core_admin', 'accounting'],
      features: [],
      dataModes: { hr_payroll: 'readonly' },
    });
    expect(set.moduleMode('hr_payroll')).toBe('readonly');
    expect(set.catalog().has('hr.employee.read')).toBe(true);
    expect(set.catalog().has('hr.employee.create')).toBe(false);
    expect(set.loaded.map((m) => m.key)).toContain('hr_payroll');
  });

  it('single items can be trimmed off (license disabledItems)', () => {
    const set = resolveModules(ALL, {
      ...everything,
      disabledItems: [
        'reports:hr.employee_list',
        'menus:hr.attendance',
        'fieldGroups:hr_payroll.employee:pf',
      ],
    });
    const md = set.baseMetadata();
    expect(md.reports.map((r) => r.key)).toEqual(['hr.salary_sheet']);
    expect(md.menu.groups[0]!.items.map((i) => i.key)).toEqual(['hr.employees']);
    expect(set.catalog().has('menu.hr.attendance')).toBe(false);
    const emp = md.entities.find((e) => e.key === 'hr_payroll.employee')!;
    expect(emp.fields.map((f) => f.key)).not.toContain('pf_member');
  });

  it('records the owner of every object for the overlay merge', () => {
    const md = resolveModules(ALL, everything).baseMetadata();
    expect(md.owners['entities:hr_payroll.attendance']).toEqual({
      module: 'hr_payroll',
      feature: 'hr_payroll.attendance',
    });
    expect(md.owners['entities:hr_payroll.employee']).toEqual({
      module: 'hr_payroll',
      feature: null,
    });
  });
});

describe('defineModule ownership checks', () => {
  it('refuses owning something the module does not declare', () => {
    expect(() =>
      defineModule({
        ...hrInput,
        features: [{ key: 'hr_payroll.x', label: t('X'), owns: { reports: ['hr.nope'] } }],
      }),
    ).toThrow(/owns reports "hr.nope", not declared/);
    expect(() =>
      defineModule({
        ...hrInput,
        features: [
          {
            key: 'hr_payroll.x',
            label: t('X'),
            owns: { fields: { 'hr_payroll.employee': ['zz'] } },
          },
        ],
      }),
    ).toThrow(/owns field "hr_payroll.employee.zz"/);
    expect(() =>
      defineModule({
        ...hrInput,
        features: [{ key: 'hr_payroll.x', label: t('X'), owns: { routes: ['/crm/leads*'] } }],
      }),
    ).toThrow(/outside \/hr/);
  });

  it('refuses an entity of another module or permission prefix', () => {
    expect(() =>
      defineModule({
        ...hrInput,
        metadata: { entities: [{ ...employee, permissionsKey: 're.employee' }] },
        features: [],
      }),
    ).toThrow(/permissionsKey must start with "hr."/);
  });
});
