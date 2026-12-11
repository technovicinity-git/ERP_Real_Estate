// P2-01 AC: every metadata type has an exported schema and the sample definitions validate.
// Plus a failing case (readable path and message) for each rule inside a definition.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import {
  AutomationSchema,
  type Dashboard,
  DashboardSchema,
  type EntityDefinition,
  EntityDefinitionSchema,
  EXPR_LIMITS,
  EXPR_OPERATORS,
  ExprSchema,
  exprStats,
  exprVars,
  FeatureFlagSchema,
  FormDefinitionSchema,
  isValidCron,
  NotificationTemplateSchema,
  NumberSeriesDefinitionSchema,
  OVERLAY_OPERATIONS,
  OverlayPackageSchema,
  PrintTemplateSchema,
  ReportDefinitionSchema,
  RoleTemplateSchema,
  SettingDefinitionSchema,
  transitionPermission,
  TranslationSchema,
  ViewDefinitionSchema,
  type WorkflowDefinition,
  WorkflowDefinitionSchema,
} from '../../src/index.js';
import * as s from '../fixtures/samples.js';

/** The issues of a failed parse as "path: message". */
function issues(schema: z.ZodType, value: unknown): string[] {
  const r = schema.safeParse(value);
  expect(r.success, 'expected the parse to fail').toBe(false);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

const ok = (schema: z.ZodType, value: unknown) => {
  const r = schema.safeParse(value);
  expect(r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toEqual(
    [],
  );
  return r.data;
};

describe('AC: the sample definitions validate', () => {
  it.each([
    ['entity unit', EntityDefinitionSchema, s.unitEntity],
    ['entity booking', EntityDefinitionSchema, s.bookingEntity],
    ['custom entity site visit', EntityDefinitionSchema, s.siteVisitEntity],
    ['form unit.default', FormDefinitionSchema, s.unitForm],
    ['form unit.sales', FormDefinitionSchema, s.unitSalesForm],
    ['kanban view', ViewDefinitionSchema, s.availableUnitsKanban],
    ['table view', ViewDefinitionSchema, s.availableUnitsTable],
    ['workflow', WorkflowDefinitionSchema, s.bookingWorkflow],
    ['scheduled automation', AutomationSchema, s.dueReminder],
    ['record automation', AutomationSchema, s.onConfirm],
    ['print template', PrintTemplateSchema, s.moneyReceipt],
    ['report (entity)', ReportDefinitionSchema, s.collectionReport],
    ['report (sql view)', ReportDefinitionSchema, s.trialBalance],
    ['dashboard', DashboardSchema, s.mgmtDashboard],
    ['select setting', SettingDefinitionSchema, s.lateFeePolicy],
    ['int setting', SettingDefinitionSchema, s.graceDays],
    ['feature flag', FeatureFlagSchema, s.rentalFlag],
    ['role template', RoleTemplateSchema, s.collectionOfficer],
    ['overlay package', OverlayPackageSchema, s.overlayPackage],
  ] as const)('%s', (_, schema, value) => {
    ok(schema, value);
  });

  it('applies defaults', () => {
    const unit = EntityDefinitionSchema.parse(s.siteVisitEntity);
    expect(unit).toMatchObject({
      auditLevel: 'changes',
      searchFields: [],
      children: [],
      hooks: [],
    });
    const receipt = PrintTemplateSchema.parse(s.moneyReceipt);
    expect(receipt).toMatchObject({ pageNumbers: true, locale: 'user', marginsMm: { top: 15 } });
  });

  it('the overlay sample uses every operation', () => {
    const used = new Set(s.overlayPackage.operations.map((o) => o.op));
    const missing = OVERLAY_OPERATIONS.filter((o) => !used.has(o) && !o.startsWith('hide'));
    expect(missing).toEqual([]);
    expect(OVERLAY_OPERATIONS).toContain('putNotificationTemplate');
  });

  it('exports inferred types', () => {
    expectTypeOf<EntityDefinition['kind']>().toEqualTypeOf<
      'master' | 'transaction' | 'child' | 'setting'
    >();
    expectTypeOf<WorkflowDefinition['initial']>().toBeString();
    expectTypeOf<Dashboard['widgets'][number]['type']>().toEqualTypeOf<
      'kpi' | 'chart' | 'list' | 'table'
    >();
  });

  it('reuses the P1-09/P1-10 schemas for number series and notification templates', () => {
    ok(NumberSeriesDefinitionSchema, s.overlayPackage.operations[15]!.numberSeries);
    expect(NotificationTemplateSchema.safeParse({ key: 'x', defaults: {} }).success).toBe(false);
  });
});

describe('expressions', () => {
  it('accepts JSONLogic with our custom operators', () => {
    ok(ExprSchema, { if: [{ '>': [{ var: 'amount' }, 500000] }, 'large', 'small'] });
    ok(ExprSchema, { round: [{ '*': [{ var: 'area_sft' }, { var: 'rate_per_sft' }] }, 2] });
    ok(ExprSchema, { daysBetween: [{ var: 'today' }, { var: 'due_date' }] });
    ok(ExprSchema, 'plain');
    expect(EXPR_OPERATORS).toEqual(expect.arrayContaining(['addMonths', 'lookup', 'sum', 'var']));
  });

  it('refuses unknown operators, multi-key objects, too deep or too large', () => {
    expect(issues(ExprSchema, { eval: ['1+1'] })).toEqual([': Unknown operator "eval"']);
    expect(issues(ExprSchema, { and: [true, { '==': [1, 1], '!=': [1, 2] }] })).toEqual([
      'and.1: An operation has exactly one operator key',
    ]);
    let deep: unknown = 1;
    for (let i = 0; i < EXPR_LIMITS.maxDepth; i++) deep = { '!': [deep] };
    expect(issues(ExprSchema, deep)[0]).toMatch(/too deep/);
    expect(
      issues(ExprSchema, { cat: Array.from({ length: EXPR_LIMITS.maxNodes }, () => 'x') })[0],
    ).toMatch(/too large/);
    expect(exprStats({ '+': [1, { var: 'a' }] })).toEqual({ depth: 4, nodes: 5 });
  });

  it('lists the variables an expression reads', () => {
    expect(
      exprVars({
        and: [
          { '==': [{ var: 'payment_mode' }, 'cheque'] },
          { '>': [{ var: ['parent.amount', 0] }, { var: 'settings.min' }] },
          { var: 'payment_mode' },
        ],
      }),
    ).toEqual(['payment_mode', 'parent.amount', 'settings.min']);
  });
});

describe('entities and fields', () => {
  const entity = (patch: object) => ({ ...s.siteVisitEntity, ...patch });
  const field = (f: object) => ({ key: 'f', label: { en: 'F' }, storage: 'column', ...f });

  it('refuses duplicate keys, a missing title field, wrong table prefixes', () => {
    const dup = issues(
      EntityDefinitionSchema,
      entity({ fields: [...s.siteVisitEntity.fields, s.siteVisitEntity.fields[0]] }),
    );
    expect(dup).toEqual(['fields.4: Duplicate field "visitor" (also at 0)']);
    expect(issues(EntityDefinitionSchema, entity({ titleField: 'nope' }))).toEqual([
      'titleField: No field "nope"',
    ]);
    expect(issues(EntityDefinitionSchema, entity({ table: 'site_visit' }))).toEqual([
      'table: A custom entity table must start with "x_"',
    ]);
    expect(issues(EntityDefinitionSchema, { ...s.unitEntity, table: 'x_units' })).toEqual([
      'table: Only custom entities use "x_" tables',
    ]);
    expect(
      issues(
        EntityDefinitionSchema,
        entity({ fields: [field({ key: 'visitor', type: 'text', storage: 'cf' })] }),
      ),
    ).toEqual(['fields.0.storage: Fields of a custom entity are columns']);
  });

  it('checks each field type’s own settings', () => {
    const one = (f: object) =>
      issues(EntityDefinitionSchema, entity({ titleField: 'f', fields: [field(f)] }));
    expect(one({ type: 'select' })).toEqual([
      'fields.0.options: A select field needs options or optionsSource',
    ]);
    expect(one({ type: 'text', options: [{ value: 'a', label: { en: 'A' } }] })).toEqual([
      'fields.0.options: Only select fields have options',
    ]);
    expect(
      one({
        type: 'select',
        options: [
          { value: 'a', label: { en: 'A' } },
          { value: 'a', label: { en: 'B' } },
        ],
      }),
    ).toEqual(['fields.0.options.1: Duplicate option value "a" (also at 0)']);
    expect(one({ type: 'lookup' })).toEqual([
      'fields.0.lookup: A lookup field needs lookup.entity',
    ]);
    expect(one({ type: 'formula' })).toEqual(['fields.0.formula: A formula field needs formula']);
    expect(one({ type: 'formula', formula: { var: 'a' }, required: true })).toEqual([
      'fields.0.required: Computed fields cannot be required or have a default',
    ]);
    expect(one({ type: 'text', precision: 2 })).toEqual([
      'fields.0.precision: Only numeric fields have precision',
    ]);
    expect(one({ type: 'int', validation: { maxLength: 3 } })).toEqual([
      'fields.0.validation: Length and pattern apply to text fields',
    ]);
    expect(one({ type: 'text', validation: { pattern: '(' } })).toEqual([
      'fields.0.validation.pattern: Not a valid regular expression',
    ]);
    expect(one({ type: 'int', validation: { min: 5, max: 1 } })).toEqual([
      'fields.0.validation.max: max is below min',
    ]);
    expect(one({ type: 'json', unique: true })).toEqual([
      'fields.0.unique: This field type cannot be unique or indexed',
    ]);
    expect(one({ type: 'text', required: { nope: [] } })[0]).toMatch(/fields\.0\.required/);
  });

  it('a rollup needs a child table field, a table field needs its children entry', () => {
    const fields = s.bookingEntity.fields.filter((f) => f.key !== 'installments');
    expect(issues(EntityDefinitionSchema, { ...s.bookingEntity, fields })).toEqual([
      'fields.7.rollup.child: No child table field "installments"',
    ]);
    expect(issues(EntityDefinitionSchema, { ...s.bookingEntity, children: [] })).toEqual([
      'fields.7.table: List "installments" in children with the same entity',
    ]);
  });
});

describe('forms, views, workflows, automations', () => {
  it('forms: a field placed once, colSpan within the section, form.<key> permission', () => {
    const tab = s.unitForm.layout.tabs[0]!;
    const twice = {
      ...s.unitForm,
      layout: {
        tabs: [
          {
            ...tab,
            sections: [tab.sections[0]!, { ...tab.sections[1]!, items: [{ field: 'code' }] }],
          },
        ],
      },
    };
    expect(issues(FormDefinitionSchema, twice)).toEqual([
      'layout.tabs.0.sections.1.items.0.field: Field "code" is placed twice',
    ]);
    const wide = {
      ...s.unitForm,
      layout: {
        tabs: [
          { ...tab, sections: [{ key: 'a', columns: 1, items: [{ field: 'code', colSpan: 2 }] }] },
        ],
      },
    };
    expect(issues(FormDefinitionSchema, wide)).toEqual([
      'layout.tabs.0.sections.0.items.0.colSpan: colSpan 2 is wider than the section (1)',
    ]);
    expect(
      issues(FormDefinitionSchema, { ...s.unitSalesForm, permission: 're.unit.read' }),
    ).toEqual(['permission: A form permission is "form.<key>"']);
    // Never a role name where a permission is required.
    expect(
      issues(FormDefinitionSchema, { ...s.unitSalesForm, permission: 'sales_manager' })[0],
    ).toMatch(/^permission:/);
  });

  it('views: kanban needs its lane field; view.<key> permission', () => {
    expect(
      issues(ViewDefinitionSchema, { ...s.availableUnitsKanban, kanbanField: undefined }),
    ).toEqual(['kanbanField: A kanban view needs kanbanField']);
    expect(
      issues(ViewDefinitionSchema, { ...s.availableUnitsKanban, permission: 'menu.re.units' }),
    ).toEqual(['permission: A view permission is "view.<key>"']);
    expect(
      issues(ViewDefinitionSchema, {
        ...s.availableUnitsTable,
        filters: { field: 'x', op: 'regex', value: 1 },
      }).length,
    ).toBeGreaterThan(0);
  });

  it('workflows: declared states, nothing leaves a final state, every state reachable', () => {
    const wf = s.bookingWorkflow;
    expect(issues(WorkflowDefinitionSchema, { ...wf, initial: 'start' })).toEqual([
      'initial: No state "start"',
    ]);
    const bad = {
      ...wf,
      transitions: [
        ...wf.transitions,
        { key: 'reopen', from: ['rejected'], to: 'limbo', label: { en: 'x' } },
      ],
    };
    expect(issues(WorkflowDefinitionSchema, bad)).toEqual([
      'transitions.3.from.0: "rejected" is final: nothing leaves it',
      'transitions.3.to: No state "limbo"',
    ]);
    const unreachable = { ...wf, transitions: wf.transitions.filter((t) => t.key !== 'reject') };
    expect(issues(WorkflowDefinitionSchema, unreachable)).toEqual([
      'states.3: State "rejected" cannot be reached from "draft"',
    ]);
    const escalate = structuredClone(wf);
    delete (escalate.transitions[1]!.approval!.steps[0] as { slaHours?: number }).slaHours;
    expect(issues(WorkflowDefinitionSchema, escalate)).toEqual([
      'transitions.1.approval.steps.0.escalateTo: Escalation needs slaHours',
    ]);
    expect(transitionPermission('booking.approval', 'confirm')).toBe('wf.booking.approval.confirm');
  });

  it('workflows: a pending state is declared, not final, and needs approval steps', () => {
    const wf = structuredClone(s.bookingWorkflow);
    const withApproval = wf.transitions.findIndex((t) => t.approval);
    const pending = (t: object) => ({
      ...wf,
      transitions: wf.transitions.map((x, i) => (i === withApproval ? { ...x, ...t } : x)),
    });
    expect(WorkflowDefinitionSchema.safeParse(pending({ pendingState: 'pending' })).success).toBe(
      true,
    );
    expect(issues(WorkflowDefinitionSchema, pending({ pendingState: 'limbo' }))).toEqual([
      `transitions.${withApproval}.pendingState: No state "limbo"`,
    ]);
    expect(issues(WorkflowDefinitionSchema, pending({ pendingState: 'rejected' }))).toEqual([
      `transitions.${withApproval}.pendingState: "rejected" is final: it can't wait for an approval`,
    ]);
    const noApproval = wf.transitions.findIndex((t) => !t.approval);
    const bad = {
      ...wf,
      transitions: wf.transitions.map((x, i) =>
        i === noApproval ? { ...x, pendingState: 'pending' } : x,
      ),
    };
    expect(issues(WorkflowDefinitionSchema, bad)).toEqual([
      `transitions.${noApproval}.pendingState: A pending state needs approval steps`,
    ]);
  });

  it('automations: cron, transition name, https webhooks with a secret reference', () => {
    expect(isValidCron('0 9 * * *')).toBe(true);
    expect(isValidCron('*/15 8-18 * * 1-5')).toBe(true);
    expect(isValidCron('0 9 * *')).toBe(false);
    expect(isValidCron('60 9 * * *')).toBe(false);
    expect(isValidCron('0 9 31-1 * *')).toBe(false);
    expect(
      issues(AutomationSchema, {
        ...s.dueReminder,
        trigger: { ...s.dueReminder.trigger, cron: 'every day' },
      }),
    ).toEqual(['trigger.cron: Use a 5-field cron, e.g. "0 9 * * *"']);
    expect(
      issues(AutomationSchema, {
        ...s.onConfirm,
        trigger: { ...s.onConfirm.trigger, transition: undefined },
      }),
    ).toEqual(['trigger.transition: Name the transition']);
    const http = {
      ...s.onConfirm,
      actions: [{ type: 'webhook', url: 'http://crm.example.com', secretRef: 'k1', payload: 1 }],
    };
    expect(issues(AutomationSchema, http)[0]).toMatch(/^actions\.0\.url/);
    const event = { ...s.onConfirm, trigger: { type: 'event', event: 'real_estate.unit.blocked' } };
    expect(issues(AutomationSchema, event)).toEqual([
      'actions.0: set_field needs a record trigger',
    ]);
  });
});

describe('print templates, reports, dashboards, settings, roles, overlays', () => {
  it('print templates refuse scripts', () => {
    for (const html of [
      '<script>alert(1)</script>',
      '<img src=x onerror="x()">',
      '<a href="javascript:x()">',
    ]) {
      expect(issues(PrintTemplateSchema, { ...s.moneyReceipt, html })).toEqual([
        'html: Scripts are not allowed in templates',
      ]);
    }
  });

  it('reports: params and chart columns exist; no free SQL', () => {
    expect(
      issues(ReportDefinitionSchema, {
        ...s.collectionReport,
        filters: [{ field: 'x', op: 'eq', param: 'nope' }],
      }),
    ).toEqual(['filters.0.param: No parameter "nope"']);
    expect(
      issues(ReportDefinitionSchema, {
        ...s.collectionReport,
        chart: { type: 'bar', x: 'project', y: ['gone'] },
      }),
    ).toEqual(['chart.y: No column "gone"']);
    expect(
      issues(ReportDefinitionSchema, {
        ...s.trialBalance,
        source: { sqlView: 'x; drop table users' },
      })[0],
    ).toMatch(/^source/);
    expect(
      issues(ReportDefinitionSchema, {
        ...s.trialBalance,
        columns: [{ key: 'a', expr: '1; select', label: { en: 'A' } }],
      })[0],
    ).toMatch(/^columns\.0\.expr/);
  });

  it('dashboards: KPI value column, the 12-column grid', () => {
    const w = s.mgmtDashboard.widgets[0]!;
    expect(
      issues(DashboardSchema, { ...s.mgmtDashboard, widgets: [{ ...w, value: undefined }] }),
    ).toEqual(['widgets.0.value: A KPI widget names the value column']);
    expect(
      issues(DashboardSchema, {
        ...s.mgmtDashboard,
        widgets: [{ ...w, layout: { x: 10, y: 0, w: 4, h: 2 } }],
      }),
    ).toEqual(['widgets.0.layout.w: The widget goes past the 12-column grid']);
  });

  it('settings: typed defaults (money as a string), select defaults among the options', () => {
    expect(issues(SettingDefinitionSchema, { ...s.lateFeePolicy, default: 'weekly' })).toEqual([
      'default: The default is not one of the options',
    ]);
    expect(
      issues(SettingDefinitionSchema, {
        key: 'a.fee',
        type: 'money',
        label: { en: 'Fee' },
        default: 500,
      }),
    ).toEqual(['default: Money and decimal values are strings, e.g. "500.00"']);
    expect(issues(SettingDefinitionSchema, { ...s.graceDays, default: 1.5 })).toEqual([
      'default: The default must be a whole number',
    ]);
    ok(TranslationSchema, { locale: 'en', key: 'menu.re.units', text: 'Flats' });
  });

  it('role templates: permission keys or globs only, no duplicates', () => {
    expect(
      issues(RoleTemplateSchema, {
        ...s.collectionOfficer,
        grants: [{ key: 'collection_officer' }],
      })[0],
    ).toMatch(/^grants\.0\.key/);
    expect(
      issues(RoleTemplateSchema, {
        ...s.collectionOfficer,
        grants: [{ key: 're.sale.read' }, { key: 're.sale.read' }],
      }),
    ).toEqual(['grants.1: Duplicate grant "re.sale.read" (also at 0)']);
  });

  it('overlays: unknown operations, empty patches and key/type changes are refused', () => {
    const pkg = (op: object) => ({ ...s.overlayPackage, operations: [op] });
    expect(issues(OverlayPackageSchema, pkg({ op: 'dropTable', table: 'users' }))[0]).toMatch(
      /^operations\.0\.op/,
    );
    expect(
      issues(
        OverlayPackageSchema,
        pkg({ op: 'patchField', entity: 'real_estate.unit', field: 'facing', patch: {} }),
      ),
    ).toEqual(['operations.0.patch: An empty patch']);
    expect(
      issues(
        OverlayPackageSchema,
        pkg({
          op: 'patchField',
          entity: 'real_estate.unit',
          field: 'facing',
          patch: { type: 'int' },
        }),
      )[0],
    ).toMatch(/operations\.0\.patch/);
    expect(
      issues(OverlayPackageSchema, { ...s.overlayPackage, requiresRuntime: 'latest' })[0],
    ).toMatch(/^requiresRuntime/);
  });
});
