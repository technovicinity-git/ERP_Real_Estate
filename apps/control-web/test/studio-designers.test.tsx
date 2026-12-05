// Studio designers (P3-09..P3-11): the form designer's model (keyboard moves across sections and
// tabs, empty sections dropped), the AC "designer output validates and renders identically in
// runtime" (the preview and a plain runtime MetadataForm give the same markup — snapshot), the
// generic draft operations, report grouping, the template diff and the workflow simulation.
import {
  defineModule,
  type EntityDefinition,
  type FormDefinition,
  mergeMetadata,
  OverlayPackageSchema,
  resolveModules,
  sampleRecords,
} from '@nexus/core-metadata';
import { createTranslator, englishMessages, formRendererLabels } from '@nexus/i18n';
import { MetadataForm } from '@nexus/ui';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { PREVIEW_CTX, PreviewForm } from '../src/features/studio/form/FormPreview';
import {
  addSection,
  duplicateItem,
  type Layout,
  moveToSection,
  newForm,
  placedFields,
  stepItem,
  toDefinition,
} from '../src/features/studio/form/model';
import {
  findPut,
  isHiddenObject,
  omit,
  putObject,
  removePut,
  setMenu,
  setObjectHidden,
  setSettingValue,
  setTranslation,
  translationOf,
} from '../src/features/studio/ops';
import { lineDiff } from '../src/features/studio/print/PrintEditor';
import { normalizeReport } from '../src/features/studio/ReportBuilder';
import { autoLayout, simulate, type Workflow } from '../src/features/studio/workflow/model';

const t = (en: string, bn: string) => ({ en, bn });

const hr = defineModule({
  key: 'hr_payroll',
  permissionPrefix: 'hr',
  label: t('HR', 'মানবসম্পদ'),
  metadata: {
    entities: [
      {
        key: 'hr_payroll.employee',
        module: 'hr_payroll',
        table: 'hr_employees',
        label: t('Employee', 'কর্মী'),
        labelPlural: t('Employees', 'কর্মীবৃন্দ'),
        scope: 'company',
        kind: 'master',
        titleField: 'full_name',
        permissionsKey: 'hr.employee',
        fields: [
          {
            key: 'full_name',
            type: 'text',
            storage: 'column',
            required: true,
            label: t('Name', 'নাম'),
          },
          { key: 'phone', type: 'phone', storage: 'column', label: t('Phone', 'ফোন') },
          {
            key: 'status',
            type: 'select',
            storage: 'column',
            label: t('Status', 'অবস্থা'),
            options: [
              { value: 'active', label: t('Active', 'সক্রিয়') },
              { value: 'left', label: t('Left', 'চলে গেছেন') },
            ],
          },
          { key: 'gross', type: 'money', storage: 'column', label: t('Gross', 'মোট বেতন') },
        ],
      },
    ],
  },
});
const modules = resolveModules([hr], { modules: ['hr_payroll'], features: [] });
const base = modules.baseMetadata();
const employee = base.entities[0]!;

function designed(): Layout {
  let f = newForm(
    'employee.studio',
    employee.key,
    t('Employee', 'কর্মী'),
    employee.fields,
    t('Main', 'মূল'),
  );
  f = addSection(f, 0, t('Contact', 'যোগাযোগ'));
  f = {
    ...f,
    layout: {
      tabs: [
        {
          ...f.layout.tabs[0]!,
          sections: [
            {
              ...f.layout.tabs[0]!.sections[0]!,
              items: [{ field: 'full_name' }, { field: 'status' }],
            },
            {
              ...f.layout.tabs[0]!.sections[1]!,
              items: [
                { field: 'phone', overrides: { hidden: { '==': [{ var: 'status' }, 'left'] } } },
                { html: t('Office numbers only', 'শুধু অফিসের নম্বর') },
              ],
            },
          ],
        },
      ],
    },
  };
  return f;
}

describe('form designer model', () => {
  it('a keyboard move crosses section boundaries and back', () => {
    const f = designed();
    // status (section 0, last) moves down: first item of section 1.
    const down = stepItem(f, { tab: 0, section: 0, item: 1 }, 1)!;
    expect(down.at).toEqual({ tab: 0, section: 1, item: 0 });
    expect(down.form.layout.tabs[0]!.sections[1]!.items[0]).toEqual({ field: 'status' });
    const up = stepItem(down.form, down.at, -1)!;
    expect(up.form).toEqual(f);
    expect(stepItem(f, { tab: 0, section: 0, item: 0 }, -1)).toBeNull();
  });

  it('moves to a section, duplicates notes only, and drops empty sections when saving', () => {
    let f = designed();
    f = moveToSection(f, { tab: 0, section: 0, item: 0 }, 0, 1).form;
    expect(placedFields(f)).toEqual(new Set(['status', 'phone', 'full_name']));
    expect(duplicateItem(f, { tab: 0, section: 1, item: 0 })).toBeNull();
    const dup = duplicateItem(f, { tab: 0, section: 1, item: 1 })!;
    expect(dup.layout.tabs[0]!.sections[1]!.items).toHaveLength(4);
    const empty = addSection(f, 0);
    expect(toDefinition(empty).layout.tabs[0]!.sections).toHaveLength(2);
  });
});

describe('designer output (P3-09 AC)', () => {
  it('validates with the runtime merge and renders exactly like the runtime form (snapshot)', () => {
    const operations = putObject([], 'form', toDefinition(designed()));
    const merged = mergeMetadata(
      base,
      OverlayPackageSchema.parse({ packageVersion: 1, requiresRuntime: '>=1.0.0', operations }),
      { modules },
    );
    expect(merged.errors).toEqual([]);
    const form = merged.metadata.forms.find((f) => f.key === 'employee.studio') as FormDefinition;
    const entity = merged.metadata.entities[0] as EntityDefinition;
    const labels = formRendererLabels(createTranslator('en', englishMessages));
    for (const mode of ['create', 'edit', 'view'] as const) {
      const studio = renderToStaticMarkup(
        <PreviewForm entity={entity} form={form} mode={mode} locale="en" labels={labels} />,
      );
      const record = mode === 'create' ? {} : (createSample(entity) ?? {});
      const runtime = renderToStaticMarkup(
        <MetadataForm
          entity={entity}
          form={form}
          record={record}
          onChange={() => undefined}
          mode={mode}
          ctx={PREVIEW_CTX}
          locale="en"
          labels={labels}
        />,
      );
      expect(studio).toBe(runtime);
      if (mode === 'edit') expect(studio).toMatchSnapshot();
    }
  });
});

// The preview's sample record (same function the preview uses).
const createSample = (e: EntityDefinition) => sampleRecords(e, 1)[0];

describe('generic draft operations', () => {
  it('puts, replaces, restores, hides and shows objects', () => {
    const view = {
      key: 'employee.list',
      entity: 'hr_payroll.employee',
      type: 'table',
      columns: [{ field: 'full_name' }],
    };
    let ops = putObject([], 'view', view);
    ops = putObject(ops, 'view', { ...view, pageSize: 25 } as typeof view);
    expect(ops).toHaveLength(1);
    expect(findPut<{ pageSize: number }>(ops, 'view', 'employee.list')?.pageSize).toBe(25);
    ops = setObjectHidden(ops, 'view', 'employee.list', true);
    expect(ops).toEqual([{ op: 'hideView', key: 'employee.list' }]);
    expect(isHiddenObject(ops, 'view', 'employee.list')).toBe(true);
    ops = putObject(ops, 'view', view);
    expect(isHiddenObject(ops, 'view', 'employee.list')).toBe(false);
    expect(removePut(ops, 'view', 'employee.list')).toEqual([]);
  });

  it('settings, translations and the menu are single operations per key', () => {
    let ops = setSettingValue([], 'hr_payroll.grace_days', 5);
    ops = setSettingValue(ops, 'hr_payroll.grace_days', 7);
    expect(ops).toEqual([{ op: 'setSetting', key: 'hr_payroll.grace_days', value: 7 }]);
    expect(setSettingValue(ops, 'hr_payroll.grace_days', undefined)).toEqual([]);
    ops = setTranslation([], 'bn', 'menu.hr.employees', ' কর্মী ');
    expect(translationOf(ops, 'bn', 'menu.hr.employees')).toBe('কর্মী');
    expect(setTranslation(ops, 'bn', 'menu.hr.employees', '')).toEqual([]);
    ops = setMenu([{ op: 'hideMenuItem', key: 'x' }], { key: 'main', groups: [] });
    expect(ops).toEqual([{ op: 'putMenu', menu: { key: 'main', groups: [] } }]);
    expect(omit({ a: 1, b: 2 }, 'a')).toEqual({ b: 2 });
  });
});

describe('report, print and workflow helpers', () => {
  it('groups by the non-aggregated columns whenever a column aggregates', () => {
    const r = normalizeReport({
      key: 'hr.by_status',
      label: t('By status', 'অবস্থা অনুযায়ী'),
      category: 'hr',
      source: { entity: 'hr_payroll.employee', joins: [] },
      columns: [
        { key: 'status', expr: 'status', label: t('Status', 'অবস্থা') },
        { key: 'n', expr: 'count(*)', label: t('Employees', 'কর্মী') },
      ],
    });
    expect(r.groupBy).toEqual(['status']);
    expect(normalizeReport({ ...r, columns: [r.columns[0]!] }).groupBy).toEqual([]);
  });

  it('diffs a template against its base by line', () => {
    expect(lineDiff('a\nb\nc', 'a\nB\nc\nd')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'same', text: 'c' },
      { kind: 'add', text: 'd' },
    ]);
  });

  it('lays a workflow out left to right and simulates approvals with the runtime evaluator', () => {
    const wf: Workflow = {
      key: 'booking.approval',
      entity: 'real_estate.booking',
      stateField: 'status',
      initial: 'draft',
      states: [
        { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
        { key: 'pending', label: t('Pending', 'অপেক্ষমাণ'), color: 'warning', editable: false },
        {
          key: 'confirmed',
          label: t('Confirmed', 'নিশ্চিত'),
          color: 'success',
          editable: false,
          final: true,
        },
      ],
      transitions: [
        { key: 'submit', from: ['draft'], to: 'pending', label: t('Submit', 'জমা দিন') },
        {
          key: 'confirm',
          from: ['pending'],
          to: 'confirmed',
          label: t('Confirm', 'নিশ্চিত করুন'),
          approval: {
            steps: [
              {
                name: t('Manager', 'ব্যবস্থাপক'),
                rule: 'any',
                approvers: [{ type: 'permission', value: 're.booking.approve' }],
                condition: { '>': [{ var: 'discount' }, 100000] },
              },
            ],
          },
        },
      ],
    };
    const pos = autoLayout(wf);
    expect(pos['draft']!.x).toBeLessThan(pos['pending']!.x);
    expect(pos['pending']!.x).toBeLessThan(pos['confirmed']!.x);
    const big = simulate(wf, 'pending', { discount: 150000 });
    expect(big[0]).toMatchObject({ allowed: true, permission: 'wf.booking.approval.confirm' });
    expect(big[0]!.steps[0]!.applies).toBe(true);
    expect(simulate(wf, 'pending', { discount: 5000 })[0]!.steps[0]!.applies).toBe(false);
  });
});
