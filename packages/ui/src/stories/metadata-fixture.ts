// Sample metadata for the renderer stories and tests (P2-09/P2-10): a custom "site visit"
// entity with a conditional required field, a formula, a lookup and a child table.
import {
  type EntityDefinition,
  EntityDefinitionSchema,
  type FormDefinition,
  FormDefinitionSchema,
  type ViewDefinition,
  ViewDefinitionSchema,
} from '@nexus/core-metadata';

import type { LookupOption, MetadataFormLabels } from '../metadata/types.js';

const t = (en: string, bn: string) => ({ en, bn });

export const visitLine: EntityDefinition = EntityDefinitionSchema.parse({
  key: 'x.site_visit_line',
  module: 'x',
  table: 'x_site_visit_line',
  label: t('Line', 'লাইন'),
  labelPlural: t('Lines', 'লাইন'),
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
      label: t('Visit', 'ভিজিট'),
      lookup: { entity: 'x.site_visit' },
    },
    { key: 'item', type: 'text', storage: 'column', required: true, label: t('Item', 'বিষয়') },
    { key: 'amount', type: 'money', storage: 'column', required: true, label: t('Amount', 'টাকা') },
  ],
});

export const siteVisit: EntityDefinition = EntityDefinitionSchema.parse({
  key: 'x.site_visit',
  module: 'x',
  table: 'x_site_visit',
  label: t('Site visit', 'সাইট ভিজিট'),
  labelPlural: t('Site visits', 'সাইট ভিজিট'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'visitor',
  searchFields: ['visitor'],
  isCustom: true,
  permissionsKey: 'x.site_visit',
  children: [{ key: 'lines', entity: 'x.site_visit_line', parentField: 'visit_id' }],
  fields: [
    {
      key: 'visitor',
      type: 'text',
      storage: 'column',
      required: true,
      label: t('Visitor', 'দর্শনার্থী'),
    },
    { key: 'visited_on', type: 'date', storage: 'column', label: t('Date', 'তারিখ') },
    {
      key: 'host_id',
      type: 'lookup',
      storage: 'column',
      label: t('Host', 'আয়োজক'),
      lookup: { entity: 'hr_payroll.employee' },
    },
    {
      key: 'mode',
      type: 'select',
      storage: 'column',
      label: t('Paid by', 'পরিশোধ মাধ্যম'),
      options: [
        { value: 'cash', label: t('Cash', 'নগদ'), color: 'success' },
        { value: 'cheque', label: t('Cheque', 'চেক'), color: 'info' },
      ],
    },
    {
      key: 'cheque_no',
      type: 'text',
      storage: 'column',
      label: t('Cheque no.', 'চেক নং'),
      required: { '==': [{ var: 'mode' }, 'cheque'] },
      hidden: { '!=': [{ var: 'mode' }, 'cheque'] },
    },
    { key: 'budget', type: 'money', storage: 'column', label: t('Budget', 'বাজেট') },
    {
      key: 'budget_with_vat',
      type: 'formula',
      storage: 'column',
      label: t('Budget + VAT', 'বাজেট + ভ্যাট'),
      formula: { round: [{ '*': [{ var: 'budget' }, '1.15'] }, 2] },
    },
    { key: 'notes', type: 'textarea', storage: 'column', label: t('Notes', 'মন্তব্য') },
    {
      key: 'lines',
      type: 'table',
      storage: 'column',
      label: t('Expenses', 'খরচ'),
      table: { entity: 'x.site_visit_line', parentField: 'visit_id' },
    },
  ],
});

export const siteVisitForm: FormDefinition = FormDefinitionSchema.parse({
  key: 'site_visit.default',
  entity: 'x.site_visit',
  mode: ['create', 'edit', 'view'],
  layout: {
    tabs: [
      {
        key: 'main',
        label: t('Visit', 'ভিজিট'),
        sections: [
          {
            key: 'who',
            columns: 2,
            items: [
              { field: 'visitor' },
              { field: 'visited_on' },
              { field: 'host_id' },
              { field: 'notes', colSpan: 2 },
            ],
          },
          {
            key: 'money',
            label: t('Payment', 'পরিশোধ'),
            columns: 2,
            items: [
              { field: 'mode' },
              { field: 'cheque_no' },
              { field: 'budget' },
              { field: 'budget_with_vat' },
            ],
          },
        ],
      },
      {
        key: 'expenses',
        label: t('Expenses', 'খরচ'),
        sections: [
          {
            key: 'lines',
            columns: 1,
            items: [{ childTable: 'lines', columns: ['item', 'amount'], editable: true }],
          },
        ],
      },
    ],
  },
});

export const siteVisitView: ViewDefinition = ViewDefinitionSchema.parse({
  key: 'site_visit.list',
  entity: 'x.site_visit',
  type: 'table',
  columns: [
    { field: 'visitor' },
    { field: 'visited_on' },
    { field: 'mode' },
    { field: 'budget', aggregate: 'sum' },
  ],
  quickFilters: ['mode'],
  sort: [{ field: 'visited_on', dir: 'desc' }],
});

export const formLabels: Record<'en' | 'bn', MetadataFormLabels> = {
  en: {
    required: 'required',
    yes: 'Yes',
    no: 'No',
    selectPlaceholder: 'Select…',
    searchPlaceholder: 'Type to search',
    searching: 'Searching…',
    noResults: 'Nothing found',
    clear: 'Clear',
    addRow: 'Add row',
    removeRow: 'Remove row',
    noRows: 'No rows yet',
    computed: 'Calculated',
    unsupported: 'Use the dedicated screen for this field',
  },
  bn: {
    required: 'আবশ্যক',
    yes: 'হ্যাঁ',
    no: 'না',
    selectPlaceholder: 'বাছাই করুন…',
    searchPlaceholder: 'খুঁজতে লিখুন',
    searching: 'খোঁজা হচ্ছে…',
    noResults: 'কিছু পাওয়া যায়নি',
    clear: 'মুছুন',
    addRow: 'সারি যোগ করুন',
    removeRow: 'সারি সরান',
    noRows: 'এখনো কোনো সারি নেই',
    computed: 'হিসাবকৃত',
    unsupported: 'এই ঘরের জন্য নির্দিষ্ট স্ক্রিন ব্যবহার করুন',
  },
};

export const EMPLOYEES: LookupOption[] = [
  { id: '0190f0b4-0000-7000-8000-000000000001', title: 'Karim Ahmed', subtitle: 'E-001' },
  { id: '0190f0b4-0000-7000-8000-000000000002', title: 'Salma Begum', subtitle: 'E-002' },
];

export const searchEmployees = (_entity: string, q: string) =>
  Promise.resolve(EMPLOYEES.filter((e) => e.title.toLowerCase().includes(q.toLowerCase())));
