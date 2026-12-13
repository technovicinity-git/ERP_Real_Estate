// A config package used by the metadata-engine API tests (P2-04…P2-17): custom fields on the
// HR employee (cf, indexed/unique), a custom entity with a child table, rollup and formula.
import type { OverlayPackageInput } from '@nexus/core-metadata';

import { applyPackage } from '../../src/metadata/apply.js';
import { loadModules } from '../../src/modules/registry.js';
import type { AuthWorld } from './auth.js';

const t = (en: string, bn = en) => ({ en, bn });

export const SITE_VISIT = 'x.site_visit';
export const EMPLOYEE = 'hr_payroll.employee';
export const DEPARTMENT = 'hr_payroll.department';
export const PURCHASE = 'x.purchase_request';

/** A custom purchase request with an approval workflow (P2-12): director step above 500,000. */
export const purchaseOps: OverlayPackageInput['operations'] = [
  {
    op: 'addEntity',
    entity: {
      key: PURCHASE,
      module: 'x',
      table: 'x_purchase_request',
      label: t('Purchase request', 'ক্রয় অনুরোধ'),
      labelPlural: t('Purchase requests', 'ক্রয় অনুরোধ'),
      scope: 'company',
      kind: 'transaction',
      titleField: 'item',
      isCustom: true,
      permissionsKey: 'x.purchase_request',
      workflow: 'pr.approval',
      fields: [
        { key: 'item', type: 'text', storage: 'column', required: true, label: t('Item') },
        { key: 'amount', type: 'money', storage: 'column', required: true, label: t('Amount') },
        { key: 'phone', type: 'phone', storage: 'column', label: t('Phone') },
        {
          key: 'status',
          type: 'select',
          storage: 'column',
          label: t('Status'),
          default: 'draft',
          readOnly: true,
          options: [
            { value: 'draft', label: t('Draft') },
            { value: 'submitted', label: t('Submitted') },
            { value: 'approved', label: t('Approved') },
            { value: 'rejected', label: t('Rejected') },
          ],
        },
      ],
    },
  },
  {
    op: 'putWorkflow',
    workflow: {
      key: 'pr.approval',
      entity: PURCHASE,
      stateField: 'status',
      initial: 'draft',
      states: [
        { key: 'draft', label: t('Draft'), color: 'neutral', editable: true },
        { key: 'submitted', label: t('Submitted'), color: 'info', editable: false },
        { key: 'approved', label: t('Approved'), color: 'success', editable: false, final: true },
        { key: 'rejected', label: t('Rejected'), color: 'danger', editable: false, final: true },
      ],
      transitions: [
        { key: 'submit', from: ['draft'], to: 'submitted', label: t('Submit') },
        {
          key: 'approve',
          from: ['submitted'],
          to: 'approved',
          label: t('Approve'),
          approval: {
            steps: [
              {
                name: t('Manager'),
                approvers: [{ type: 'permission', value: 'x.pr.approve_manager' }],
                rule: 'any',
                slaHours: 24,
                escalateTo: { type: 'permission', value: 'x.pr.approve_director' },
              },
              {
                name: t('Director'),
                approvers: [{ type: 'permission', value: 'x.pr.approve_director' }],
                rule: 'any',
                condition: { '>': [{ var: 'amount' }, '500000'] },
              },
            ],
          },
          effects: [{ type: 'set_field', field: 'phone', value: '01700000000' }],
        },
        {
          key: 'reject',
          from: ['submitted'],
          to: 'rejected',
          label: t('Reject'),
          requireComment: true,
        },
      ],
    },
  },
];

export function testPackage(
  version = 1,
  extra: OverlayPackageInput['operations'] = [],
): OverlayPackageInput {
  return {
    packageVersion: version,
    requiresRuntime: '>=1.0.0 <2.0.0',
    operations: [
      {
        op: 'addField',
        entity: EMPLOYEE,
        field: {
          key: 'blood_type',
          type: 'select',
          storage: 'cf',
          indexed: true,
          label: t('Blood type'),
          options: ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((v) => ({
            value: v,
            label: t(v),
          })),
        },
      },
      {
        op: 'addField',
        entity: EMPLOYEE,
        field: {
          key: 'tax_ref',
          type: 'text',
          storage: 'cf',
          unique: true,
          label: t('Tax reference'),
        },
      },
      {
        op: 'addField',
        entity: EMPLOYEE,
        field: { key: 'bonus', type: 'money', storage: 'cf', indexed: true, label: t('Bonus') },
      },
      {
        op: 'addEntity',
        entity: {
          key: 'x.site_visit_line',
          module: 'x',
          table: 'x_site_visit_line',
          label: t('Visit line'),
          labelPlural: t('Visit lines'),
          scope: 'company',
          kind: 'child',
          titleField: 'item',
          isCustom: true,
          permissionsKey: 'x.site_visit_line',
          fields: [
            {
              key: 'visit_id',
              type: 'lookup',
              storage: 'column',
              label: t('Visit'),
              lookup: { entity: SITE_VISIT },
            },
            { key: 'item', type: 'text', storage: 'column', required: true, label: t('Item') },
            { key: 'amount', type: 'money', storage: 'column', required: true, label: t('Amount') },
          ],
        },
      },
      {
        op: 'addEntity',
        entity: {
          key: SITE_VISIT,
          module: 'x',
          table: 'x_site_visit',
          label: t('Site visit', 'সাইট ভিজিট'),
          labelPlural: t('Site visits', 'সাইট ভিজিট'),
          scope: 'company',
          kind: 'transaction',
          titleField: 'visitor',
          searchFields: ['visitor', 'phone'],
          isCustom: true,
          permissionsKey: 'x.site_visit',
          children: [{ key: 'lines', entity: 'x.site_visit_line', parentField: 'visit_id' }],
          fields: [
            {
              key: 'visitor',
              type: 'text',
              storage: 'column',
              required: true,
              label: t('Visitor'),
            },
            { key: 'phone', type: 'phone', storage: 'column', label: t('Phone'), sensitive: true },
            {
              key: 'visited_on',
              type: 'date',
              storage: 'column',
              label: t('Date'),
              default: { var: 'today' },
            },
            {
              key: 'host_id',
              type: 'lookup',
              storage: 'column',
              label: t('Host'),
              lookup: { entity: EMPLOYEE },
            },
            {
              key: 'mode',
              type: 'select',
              storage: 'column',
              label: t('Paid by'),
              default: 'cash',
              options: [
                { value: 'cash', label: t('Cash') },
                { value: 'cheque', label: t('Cheque') },
              ],
            },
            {
              key: 'cheque_no',
              type: 'text',
              storage: 'column',
              label: t('Cheque no.'),
              required: { '==': [{ var: 'mode' }, 'cheque'] },
            },
            { key: 'budget', type: 'money', storage: 'column', label: t('Budget') },
            {
              key: 'budget_with_vat',
              type: 'formula',
              storage: 'column',
              label: t('Budget + VAT'),
              formula: { round: [{ '*': [{ var: 'budget' }, '1.15'] }, 2] },
            },
            {
              key: 'lines',
              type: 'table',
              storage: 'column',
              label: t('Lines'),
              table: { entity: 'x.site_visit_line', parentField: 'visit_id' },
            },
            {
              key: 'total',
              type: 'rollup',
              storage: 'column',
              label: t('Total'),
              rollup: { child: 'lines', field: 'amount', op: 'sum' },
            },
          ],
        },
      },
      {
        op: 'putView',
        view: {
          key: 'site_visit.list',
          entity: SITE_VISIT,
          type: 'table',
          columns: [{ field: 'visitor' }, { field: 'visited_on' }, { field: 'total' }],
          sort: [{ field: 'visited_on', dir: 'desc' }],
        },
      },
      {
        op: 'putMenu',
        menu: {
          key: 'main',
          groups: [
            {
              key: 'crm',
              label: t('CRM'),
              items: [
                {
                  key: 'crm.site_visits',
                  label: t('Site visits', 'সাইট ভিজিট'),
                  path: '/e/x/site_visit',
                },
              ],
            },
            {
              key: 'hr',
              label: t('HR & payroll'),
              items: [
                { key: 'hr.employees', label: t('Employees'), path: '/e/hr_payroll/employee' },
                {
                  key: 'hr.departments',
                  label: t('Departments'),
                  path: '/e/hr_payroll/department',
                },
              ],
            },
          ],
        },
      },
      ...extra,
    ],
  };
}

/** Installs a package on the world's database with the owner connection (like the agent). */
export async function install(world: AuthWorld, pkg: OverlayPackageInput = testPackage()) {
  return applyPackage(
    { ownerDb: world.owner.db, modules: loadModules() },
    { tenantId: world.tenantId, overlay: pkg, installedBy: 'test' },
  );
}
