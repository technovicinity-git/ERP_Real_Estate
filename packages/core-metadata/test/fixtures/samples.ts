// Sample metadata (P2-01 AC): realistic definitions from the module docs (08 real-estate,
// accounting), one of every type. Later tasks reuse them (evaluator, merge, renderers).
import type {
  AutomationInput,
  DashboardInput,
  EntityDefinitionInput,
  FormDefinitionInput,
  PrintTemplateInput,
  ReportDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '../../src/index.js';

const t = (en: string, bn: string) => ({ en, bn });

export const unitEntity = {
  key: 'real_estate.unit',
  module: 'real_estate',
  table: 're_units',
  label: t('Unit', 'ইউনিট'),
  labelPlural: t('Units', 'ইউনিট'),
  scope: 'company',
  kind: 'master',
  titleField: 'code',
  searchFields: ['code', 'project_id'],
  permissionsKey: 're.unit',
  auditLevel: 'full',
  system: true,
  workflow: 'unit.availability',
  hooks: ['real_estate.unit.beforeSave'],
  fields: [
    {
      key: 'code',
      type: 'text',
      label: t('Unit no.', 'ইউনিট নং'),
      storage: 'column',
      system: true,
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[A-Z0-9-]+$' },
    },
    {
      key: 'project_id',
      type: 'lookup',
      label: t('Project', 'প্রকল্প'),
      storage: 'column',
      system: true,
      required: true,
      lookup: { entity: 'real_estate.project', displayField: 'name' },
    },
    {
      key: 'unit_type',
      type: 'select',
      label: t('Type', 'ধরন'),
      storage: 'column',
      system: true,
      options: [
        { value: 'apartment', label: t('Apartment', 'অ্যাপার্টমেন্ট') },
        { value: 'plot', label: t('Plot', 'প্লট') },
        { value: 'shop', label: t('Shop', 'দোকান') },
      ],
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      readOnly: true,
      options: [
        { value: 'available', label: t('Available', 'খালি'), color: 'available' },
        { value: 'held', label: t('Held', 'হোল্ড'), color: 'held' },
        { value: 'booked', label: t('Booked', 'বুকড'), color: 'booked' },
        { value: 'sold', label: t('Sold', 'বিক্রিত'), color: 'sold' },
      ],
    },
    {
      key: 'area_sft',
      type: 'decimal',
      label: t('Area (sft)', 'আয়তন (বর্গফুট)'),
      storage: 'column',
      precision: 2,
      validation: { min: 0 },
    },
    {
      key: 'rate_per_sft',
      type: 'money',
      label: t('Rate per sft', 'প্রতি বর্গফুট দর'),
      storage: 'column',
      validation: { min: 0 },
    },
    {
      key: 'price',
      type: 'formula',
      label: t('Price', 'মূল্য'),
      storage: 'column',
      formula: { '*': [{ var: 'area_sft' }, { var: 'rate_per_sft' }] },
    },
    {
      key: 'facing',
      type: 'select',
      label: t('Facing', 'মুখ'),
      storage: 'cf',
      indexed: true,
      required: { '==': [{ var: 'unit_type' }, 'apartment'] },
      options: [
        { value: 'south', label: t('South', 'দক্ষিণ') },
        { value: 'north', label: t('North', 'উত্তর') },
      ],
    },
    {
      key: 'monthly_rent',
      type: 'money',
      label: t('Monthly rent', 'মাসিক ভাড়া'),
      storage: 'column',
      feature: 'real_estate.rental',
      fieldGroup: 'rental',
      hidden: { '!': [{ var: 'is_rentable' }] },
    },
    {
      key: 'is_rentable',
      type: 'boolean',
      label: t('For rent', 'ভাড়ার জন্য'),
      storage: 'column',
      default: false,
      feature: 'real_estate.rental',
      fieldGroup: 'rental',
    },
  ],
} satisfies EntityDefinitionInput;

export const bookingEntity = {
  key: 'real_estate.booking',
  module: 'real_estate',
  table: 're_bookings',
  label: t('Booking', 'বুকিং'),
  labelPlural: t('Bookings', 'বুকিং'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no'],
  permissionsKey: 're.booking',
  numberSeries: 're.booking',
  workflow: 'booking.approval',
  children: [
    { key: 'installments', entity: 'real_estate.booking_installment', parentField: 'booking_id' },
  ],
  fields: [
    {
      key: 'doc_no',
      type: 'text',
      label: t('Booking no.', 'বুকিং নং'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'unit_id',
      type: 'lookup',
      label: t('Unit', 'ইউনিট'),
      storage: 'column',
      required: true,
      lookup: {
        entity: 'real_estate.unit',
        filter: { field: 'status', op: 'eq', value: 'available' },
      },
    },
    {
      key: 'customer_nid',
      type: 'nid',
      label: t('Customer NID', 'গ্রাহকের এনআইডি'),
      storage: 'column',
      sensitive: true,
      defaultAccess: 'read',
    },
    {
      key: 'amount',
      type: 'money',
      label: t('Booking money', 'বুকিং মানি'),
      storage: 'column',
      required: true,
      currencyField: 'currency',
    },
    {
      key: 'currency',
      type: 'text',
      label: t('Currency', 'মুদ্রা'),
      storage: 'column',
      default: 'BDT',
    },
    {
      key: 'payment_mode',
      type: 'select',
      label: t('Paid by', 'পরিশোধের মাধ্যম'),
      storage: 'column',
      options: [
        { value: 'cash', label: t('Cash', 'নগদ') },
        { value: 'cheque', label: t('Cheque', 'চেক') },
      ],
    },
    {
      key: 'cheque_no',
      type: 'text',
      label: t('Cheque no.', 'চেক নং'),
      storage: 'column',
      required: { '==': [{ var: 'payment_mode' }, 'cheque'] },
      hidden: { '!=': [{ var: 'payment_mode' }, 'cheque'] },
    },
    {
      key: 'installments',
      type: 'table',
      label: t('Installments', 'কিস্তি'),
      storage: 'column',
      table: { entity: 'real_estate.booking_installment', parentField: 'booking_id' },
    },
    {
      key: 'scheduled_total',
      type: 'rollup',
      label: t('Scheduled total', 'মোট কিস্তি'),
      storage: 'column',
      rollup: { child: 'installments', field: 'amount', op: 'sum' },
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      options: [
        { value: 'draft', label: t('Draft', 'খসড়া') },
        { value: 'pending', label: t('Waiting for approval', 'অনুমোদনের অপেক্ষায়') },
        { value: 'confirmed', label: t('Confirmed', 'নিশ্চিত') },
        { value: 'rejected', label: t('Rejected', 'বাতিল') },
      ],
    },
  ],
} satisfies EntityDefinitionInput;

export const siteVisitEntity = {
  key: 'x.site_visit',
  module: 'x',
  table: 'x_site_visit',
  label: t('Site visit', 'সাইট ভিজিট'),
  labelPlural: t('Site visits', 'সাইট ভিজিট'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'visitor',
  isCustom: true,
  permissionsKey: 'x.site_visit',
  fields: [
    {
      key: 'visitor',
      type: 'text',
      label: t('Visitor', 'দর্শনার্থী'),
      storage: 'column',
      required: true,
    },
    { key: 'phone', type: 'phone', label: t('Phone', 'ফোন'), storage: 'column', sensitive: true },
    {
      key: 'visited_on',
      type: 'date',
      label: t('Date', 'তারিখ'),
      storage: 'column',
      default: { var: 'today' },
    },
    {
      key: 'unit_id',
      type: 'lookup',
      label: t('Unit', 'ইউনিট'),
      storage: 'column',
      lookup: { entity: 'real_estate.unit' },
    },
  ],
} satisfies EntityDefinitionInput;

export const unitForm = {
  key: 'unit.default',
  entity: 'real_estate.unit',
  mode: ['create', 'edit', 'view'],
  layout: {
    tabs: [
      {
        key: 'main',
        label: t('Unit', 'ইউনিট'),
        sections: [
          {
            key: 'basic',
            columns: 2,
            items: [
              { field: 'code' },
              { field: 'project_id' },
              { field: 'unit_type' },
              { field: 'facing' },
            ],
          },
          {
            key: 'price',
            label: t('Price', 'মূল্য'),
            columns: 3,
            items: [{ field: 'area_sft' }, { field: 'rate_per_sft' }, { field: 'price' }],
          },
        ],
      },
      {
        key: 'rental',
        label: t('Rental', 'ভাড়া'),
        visibleIf: { var: 'is_rentable' },
        sections: [
          {
            key: 'rent',
            columns: 1,
            items: [
              { field: 'is_rentable' },
              { field: 'monthly_rent' },
              { html: t('Rent is collected monthly.', 'ভাড়া মাসে মাসে আদায় হয়।') },
            ],
          },
        ],
      },
    ],
  },
  actions: [
    {
      key: 'block',
      label: t('Block', 'ব্লক'),
      action: 're.unit.block',
      permission: 're.unit.block',
      confirm: t('Block this unit?', 'ইউনিটটি ব্লক করবেন?'),
    },
  ],
} satisfies FormDefinitionInput;

export const unitSalesForm = {
  key: 'unit.sales',
  entity: 'real_estate.unit',
  mode: ['view'],
  permission: 'form.unit.sales',
  layout: {
    tabs: [
      {
        key: 'main',
        label: t('Unit', 'ইউনিট'),
        sections: [
          {
            key: 'pick',
            columns: 1,
            items: [
              { component: 're.UnitPicker', props: { showPrices: true } },
              { field: 'price', overrides: { label: t('Asking price', 'চাহিদা মূল্য') } },
            ],
          },
        ],
      },
    ],
  },
} satisfies FormDefinitionInput;

export const availableUnitsKanban = {
  key: 'unit.board',
  entity: 'real_estate.unit',
  type: 'kanban',
  kanbanField: 'status',
  columns: [{ field: 'code' }, { field: 'project_id' }, { field: 'price' }],
  quickFilters: ['project_id', 'unit_type'],
  permission: 'view.unit.board',
} satisfies ViewDefinitionInput;

export const availableUnitsTable = {
  key: 'unit.list.available',
  entity: 'real_estate.unit',
  type: 'table',
  columns: [
    { field: 'code', width: 120 },
    { field: 'project_id' },
    { field: 'area_sft', aggregate: 'sum' },
    { field: 'price', aggregate: 'sum' },
  ],
  filters: {
    and: [
      { field: 'status', op: 'eq', value: 'available' },
      { field: 'cf.facing', op: 'in', value: ['south', 'north'] },
    ],
  },
  sort: [{ field: 'code', dir: 'asc' }],
  bulkActions: ['re.unit.block'],
} satisfies ViewDefinitionInput;

export const bookingWorkflow = {
  key: 'booking.approval',
  entity: 'real_estate.booking',
  stateField: 'status',
  initial: 'draft',
  states: [
    { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
    {
      key: 'pending',
      label: t('Waiting for approval', 'অনুমোদনের অপেক্ষায়'),
      color: 'warning',
      editable: false,
    },
    {
      key: 'confirmed',
      label: t('Confirmed', 'নিশ্চিত'),
      color: 'success',
      editable: false,
      final: true,
    },
    {
      key: 'rejected',
      label: t('Rejected', 'বাতিল'),
      color: 'danger',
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
            name: t('Sales manager', 'বিক্রয় ব্যবস্থাপক'),
            approvers: [{ type: 'permission', value: 're.booking.approve' }],
            rule: 'any',
            slaHours: 24,
            escalateTo: { type: 'manager_of', value: 'requester' },
          },
          {
            name: t('Director', 'পরিচালক'),
            approvers: [{ type: 'permission', value: 're.booking.approve_large' }],
            rule: 'all',
            condition: { '>': [{ var: 'amount' }, 500000] },
          },
        ],
      },
      serviceHook: 'real_estate.booking.confirm',
      effects: [
        { type: 'send_sms', template: 're.booking_confirmed', to: { var: 'customer.phone' } },
      ],
    },
    {
      key: 'reject',
      from: ['pending'],
      to: 'rejected',
      label: t('Reject', 'বাতিল'),
      requireComment: true,
    },
  ],
} satisfies WorkflowDefinitionInput;

export const dueReminder = {
  key: 'installment.due_reminder',
  label: t('Installment due reminder', 'কিস্তির তাগাদা'),
  enabled: true,
  trigger: {
    type: 'schedule',
    cron: '0 9 * * *',
    entity: 'real_estate.installment',
    filter: {
      and: [
        { field: 'status', op: 'eq', value: 'due' },
        { field: 'due_date', op: 'date_rel', value: 'today' },
      ],
    },
  },
  actions: [{ type: 'send_sms', template: 're.installment_due', to: { var: 'customer.phone' } }],
} satisfies AutomationInput;

export const onConfirm = {
  key: 'booking.on_confirm.stamp',
  enabled: true,
  trigger: {
    type: 'record',
    entity: 'real_estate.booking',
    on: 'transition',
    transition: 'confirm',
  },
  condition: { '>': [{ var: 'amount' }, 0] },
  actions: [
    { type: 'set_field', field: 'confirmed_on', value: { var: 'today' } },
    {
      type: 'webhook',
      url: 'https://crm.example.com/hooks/booking',
      secretRef: 'crm.webhook_key',
      payload: { var: 'doc_no' },
    },
    { type: 'notify', users: { var: 'created_by' }, template: 're.booking_confirmed' },
  ],
} satisfies AutomationInput;

export const moneyReceipt = {
  key: 'money_receipt.default',
  entity: 'real_estate.collection',
  label: t('Money receipt', 'মানি রিসিট'),
  paper: 'A5',
  orientation: 'landscape',
  html: '<div class="receipt"><h1>{{t "money_receipt"}}</h1><p>{{doc_no}} · {{date receipt_date}}</p><p>{{money amount}} ({{amountInWords amount}})</p>{{qr doc_no}}</div>',
  css: '.receipt { font-family: "Noto Sans Bengali", sans-serif; }',
  footer: '<p>{{company.name}}</p>',
  assets: { logo: '0190f5a2-0000-7000-8000-0000000000f1' },
} satisfies PrintTemplateInput;

export const collectionReport = {
  key: 'collection.monthly',
  label: t('Monthly collection', 'মাসিক আদায়'),
  category: 'collections',
  source: { entity: 'real_estate.collection', joins: [{ path: 'sale.project', type: 'left' }] },
  columns: [
    { key: 'project', expr: 'sale.project.name', label: t('Project', 'প্রকল্প') },
    { key: 'receipts', expr: 'count(*)', label: t('Receipts', 'রসিদ'), format: 'number' },
    { key: 'collected', expr: 'sum(amount)', label: t('Collected', 'আদায়'), format: 'money' },
  ],
  params: [
    { key: 'from', type: 'date', label: t('From', 'শুরু') },
    { key: 'to', type: 'date', label: t('To', 'শেষ') },
  ],
  filters: [
    { field: 'receipt_date', op: 'gte', param: 'from', required: true },
    { field: 'receipt_date', op: 'lte', param: 'to', required: true },
    { field: 'status', op: 'eq' },
  ],
  groupBy: ['sale.project.name'],
  orderBy: [{ expr: 'sum(amount)', dir: 'desc' }],
  chart: { type: 'bar', x: 'project', y: ['collected'] },
} satisfies ReportDefinitionInput;

export const trialBalance = {
  key: 'acc.trial_balance',
  label: t('Trial balance', 'রেওয়ামিল'),
  category: 'accounting',
  source: { sqlView: 'rpt_trial_balance' },
  columns: [
    { key: 'account', expr: 'account_name', label: t('Account', 'হিসাব') },
    { key: 'debit', expr: 'debit', label: t('Debit', 'ডেবিট'), format: 'money' },
    { key: 'credit', expr: 'credit', label: t('Credit', 'ক্রেডিট'), format: 'money' },
  ],
} satisfies ReportDefinitionInput;

export const mgmtDashboard = {
  key: 'mgmt.home',
  label: t('Management', 'ব্যবস্থাপনা'),
  refreshSeconds: 300,
  widgets: [
    {
      key: 'collected',
      type: 'kpi',
      title: t('Collected this month', 'এই মাসে আদায়'),
      report: 'collection.monthly',
      value: 'collected',
      compareTo: 'previous_period',
      layout: { x: 0, y: 0, w: 4, h: 2 },
    },
    {
      key: 'by_project',
      type: 'chart',
      title: t('By project', 'প্রকল্প অনুযায়ী'),
      report: 'collection.monthly',
      link: '/reports/collections',
      layout: { x: 4, y: 0, w: 8, h: 4 },
    },
  ],
} satisfies DashboardInput;

export const lateFeePolicy = {
  key: 'real_estate.late_fee_policy',
  type: 'select',
  label: t('Late fee', 'বিলম্ব ফি'),
  default: 'percent_per_month',
  options: [
    { value: 'percent_per_month', label: t('Percent per month', 'মাসে শতাংশ') },
    { value: 'fixed_per_day', label: t('Fixed per day', 'দৈনিক নির্দিষ্ট') },
    { value: 'none', label: t('None', 'নেই') },
  ],
  group: 'collections',
};

export const graceDays = {
  key: 'real_estate.late_fee_grace_days',
  type: 'int',
  label: t('Grace days', 'ছাড়ের দিন'),
  default: 7,
  min: 0,
  max: 60,
};

export const rentalFlag = {
  key: 'real_estate.rental',
  label: t('Rental & lease', 'ভাড়া ও লিজ'),
  default: false,
};

export const collectionOfficer = {
  key: 'collection_officer',
  label: t('Collection officer', 'আদায় কর্মকর্তা'),
  grants: [
    { key: 're.collection.*', scope: 'project' },
    { key: 're.sale.read', scope: 'project' },
    { key: 'menu.re.collections', scope: 'all' },
    { key: 'acc.voucher.approve', scope: 'company', amountLimit: '50000.00' },
  ],
  fieldAccess: [{ entity: 'real_estate.booking', field: 'customer_nid', access: 'mask' }],
};

export const overlayPackage = {
  packageVersion: 12,
  requiresRuntime: '>=1.2.0 <2.0.0',
  operations: [
    {
      op: 'addField',
      entity: 'real_estate.customer',
      field: {
        key: 'nid_verified',
        type: 'boolean',
        storage: 'cf',
        label: t('NID verified', 'এনআইডি যাচাইকৃত'),
      },
    },
    { op: 'patchField', entity: 'real_estate.unit', field: 'facing', patch: { required: true } },
    { op: 'hideField', entity: 'real_estate.unit', field: 'view_type' },
    { op: 'reorderFields', entity: 'real_estate.unit', order: ['code', 'facing', 'project_id'] },
    { op: 'archiveField', entity: 'x.site_visit', field: 'phone' },
    { op: 'addEntity', entity: siteVisitEntity },
    { op: 'patchEntity', entity: 'real_estate.unit', patch: { searchFields: ['code'] } },
    { op: 'putForm', form: unitSalesForm },
    { op: 'putView', view: availableUnitsTable },
    { op: 'putWorkflow', workflow: bookingWorkflow },
    { op: 'putAutomation', automation: dueReminder },
    { op: 'putReport', report: collectionReport },
    { op: 'putDashboard', dashboard: mgmtDashboard },
    {
      op: 'putMenu',
      menu: {
        key: 'main',
        groups: [
          {
            key: 're',
            label: t('Real estate', 'রিয়েল এস্টেট'),
            items: [
              {
                key: 're.site_visits',
                label: t('Site visits', 'সাইট ভিজিট'),
                path: '/x/site-visits',
              },
            ],
          },
        ],
      },
    },
    { op: 'putPrintTemplate', template: moneyReceipt },
    {
      op: 'putNumberSeries',
      numberSeries: {
        key: 're.money_receipt',
        label: t('Money receipt', 'মানি রিসিট'),
        prefix: 'MR',
        defaultFormat: '{PREFIX}-{BR}-{FY}-{#####}',
        defaultReset: 'fiscal_yearly',
      },
    },
    {
      op: 'putNotificationTemplate',
      template: {
        key: 're.installment_due',
        label: t('Installment due', 'কিস্তি বকেয়া'),
        variables: [{ name: 'amount', label: t('Amount', 'টাকা'), example: '25000' }],
        defaults: {
          sms: {
            en: { body: 'Tk {{amount|money}} is due today.' },
            bn: { body: 'আজ {{amount|money}} বকেয়া।' },
          },
        },
      },
    },
    { op: 'putRoleTemplate', roleTemplate: collectionOfficer },
    { op: 'hideReport', key: 'acc.trial_balance' },
    { op: 'hideMenuItem', key: 're.leases' },
    { op: 'setSetting', key: 'real_estate.late_fee_grace_days', value: 10 },
    {
      op: 'putTranslation',
      translation: { locale: 'bn', key: 'real_estate.unit.field.facing', text: 'মুখোমুখি' },
    },
  ],
};
