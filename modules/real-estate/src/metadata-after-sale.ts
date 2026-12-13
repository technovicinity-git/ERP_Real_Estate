// Real-estate metadata after the sale (08-MODULES/real-estate.md §3.6–§3.10; P5-11, P5-12):
// waivers, cancellations (with refund instalments), transfers, registrations and handovers —
// written by their own endpoints and workflow hooks, read through the generic API — the
// approval workflows and the late-fee, cancellation, transfer and revenue settings.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import {
  ADMIN_FEE_SETTING,
  CANCELLATION_ENTITY,
  FORFEITURE_SETTING,
  HANDOVER_ENTITY,
  LATE_FEE_SETTINGS,
  REGISTRATION_ENTITY,
  REVENUE_SETTING,
  TRANSFER_ENTITY,
  TRANSFER_FEE_SETTING,
  WAIVER_APPROVAL_SETTING,
  WAIVER_ENTITY,
} from './after-sale-service.js';
import { BOUNCE_CHARGE_SETTING } from './collection-service.js';
import { HOOK_KEYS } from './hooks.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
): FieldDefinitionInput => ({
  key,
  type,
  label,
  storage: 'column',
  system: true,
  readOnly: true,
  ...extra,
});
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (entity: string) => ({ lookup: { entity } });
const REQUEST_STATES = opts(
  ['draft', 'Draft', 'খসড়া'],
  ['requested', 'Requested', 'অনুরোধকৃত'],
  ['pending_approval', 'Waiting for approval', 'অনুমোদনের অপেক্ষায়'],
  ['approved', 'Approved', 'অনুমোদিত'],
  ['withdrawn', 'Withdrawn', 'প্রত্যাহৃত'],
);

export const waiver = {
  key: WAIVER_ENTITY,
  module: 'real_estate',
  table: 're_waivers',
  label: t('Waiver', 'মওকুফ'),
  labelPlural: t('Waivers', 'মওকুফ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'reason',
  permissionsKey: 're.waiver',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  workflow: 'waiver',
  fields: [
    f('booking_id', 'lookup', t('Booking', 'বুকিং'), lookup('real_estate.booking')),
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup('real_estate.sale')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('amount', 'money', t('Amount', 'পরিমাণ')),
    f('reason', 'text', t('Reason', 'কারণ')),
    f('status', 'select', t('Status', 'অবস্থা'), { default: 'requested', options: REQUEST_STATES }),
    f('applied_on', 'date', t('Applied on', 'প্রয়োগের তারিখ')),
  ],
} satisfies EntityDefinitionInput;

export const refund = {
  key: 'real_estate.refund',
  module: 'real_estate',
  table: 're_refunds',
  label: t('Refund', 'ফেরত'),
  labelPlural: t('Refunds', 'ফেরত'),
  scope: 'company',
  kind: 'child',
  titleField: 'due_date',
  permissionsKey: 're.cancellation',
  fields: [
    f('cancellation_id', 'lookup', t('Cancellation', 'বাতিলকরণ'), lookup(CANCELLATION_ENTITY)),
    f('seq', 'int', t('No.', 'নং')),
    f('due_date', 'date', t('Due date', 'নির্ধারিত তারিখ')),
    f('amount', 'money', t('Amount', 'পরিমাণ')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      options: opts(['open', 'To pay', 'পরিশোধ বাকি'], ['paid', 'Paid', 'পরিশোধিত']),
    }),
    f('paid_on', 'date', t('Paid on', 'পরিশোধের তারিখ')),
  ],
} satisfies EntityDefinitionInput;

export const cancellation = {
  key: CANCELLATION_ENTITY,
  module: 'real_estate',
  table: 're_cancellations',
  label: t('Cancellation', 'বাতিলকরণ'),
  labelPlural: t('Cancellations', 'বাতিলকরণ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'reason',
  permissionsKey: 're.cancellation',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  workflow: 'cancellation',
  children: [{ key: 'refunds', entity: 'real_estate.refund', parentField: 'cancellation_id' }],
  fields: [
    f('request_date', 'date', t('Requested', 'অনুরোধের তারিখ')),
    f('booking_id', 'lookup', t('Booking', 'বুকিং'), lookup('real_estate.booking')),
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup('real_estate.sale')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), lookup('real_estate.unit')),
    f('party_id', 'lookup', t('Customer', 'গ্রাহক'), lookup('core_admin.party')),
    f('reason', 'text', t('Reason', 'কারণ')),
    f('paid_total', 'money', t('Paid', 'পরিশোধিত')),
    f('forfeiture_amount', 'money', t('Forfeited', 'বাজেয়াপ্ত')),
    f('admin_fee', 'money', t('Admin fee', 'প্রশাসনিক ফি')),
    f('other_deduction', 'money', t('Other deduction', 'অন্যান্য কর্তন')),
    f('refundable', 'money', t('Refundable', 'ফেরতযোগ্য')),
    f('refunded', 'money', t('Refunded', 'ফেরত দেওয়া')),
    f('status', 'select', t('Status', 'অবস্থা'), { default: 'draft', options: REQUEST_STATES }),
    f('executed_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    f('refunds', 'table', t('Refunds', 'ফেরত'), {
      table: { entity: 'real_estate.refund', parentField: 'cancellation_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const transfer = {
  key: TRANSFER_ENTITY,
  module: 'real_estate',
  table: 're_transfers',
  label: t('Transfer', 'হস্তান্তর (মালিকানা)'),
  labelPlural: t('Transfers', 'হস্তান্তর (মালিকানা)'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'reason',
  permissionsKey: 're.transfer',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  workflow: 'transfer',
  fields: [
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup('real_estate.sale')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('transfer_date', 'date', t('Date', 'তারিখ')),
    f('from_party_id', 'lookup', t('From', 'যার থেকে'), lookup('core_admin.party')),
    f('to_party_id', 'lookup', t('To', 'যার কাছে'), lookup('core_admin.party')),
    f('fee', 'money', t('Transfer fee', 'হস্তান্তর ফি')),
    f('reason', 'text', t('Reason', 'কারণ')),
    f('status', 'select', t('Status', 'অবস্থা'), { default: 'draft', options: REQUEST_STATES }),
    f('executed_on', 'date', t('Transferred on', 'হস্তান্তরের তারিখ')),
  ],
} satisfies EntityDefinitionInput;

export const registration = {
  key: REGISTRATION_ENTITY,
  module: 'real_estate',
  table: 're_registrations',
  label: t('Registration', 'রেজিস্ট্রেশন'),
  labelPlural: t('Registrations', 'রেজিস্ট্রেশন'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'deed_no',
  permissionsKey: 're.registration',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  fields: [
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup('real_estate.sale')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('deed_type', 'text', t('Deed type', 'দলিলের ধরন')),
    f('deed_no', 'text', t('Deed no.', 'দলিল নং')),
    f('deed_date', 'date', t('Deed date', 'দলিলের তারিখ')),
    f('sub_registry_office', 'text', t('Sub-registry office', 'সাব-রেজিস্ট্রি অফিস')),
    f('registration_cost', 'money', t('Registration cost', 'রেজিস্ট্রেশন খরচ')),
    f('cost_paid_by', 'select', t('Paid by', 'যে পরিশোধ করে'), {
      options: opts(['customer', 'Customer', 'গ্রাহক'], ['company', 'Company', 'কোম্পানি']),
    }),
    f('stamp_duty', 'money', t('Stamp duty', 'স্ট্যাম্প শুল্ক')),
    f('gain_tax', 'money', t('Gain tax', 'গেইন ট্যাক্স')),
    f('mutation_no', 'text', t('Mutation no.', 'নামজারি নং')),
    f('mutation_status', 'select', t('Mutation', 'নামজারি'), {
      options: opts(
        ['none', 'Not applied', 'আবেদন হয়নি'],
        ['applied', 'Applied', 'আবেদনকৃত'],
        ['done', 'Done', 'সম্পন্ন'],
      ),
    }),
    f('note', 'textarea', t('Note', 'নোট')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      options: opts(['in_progress', 'In progress', 'চলছে'], ['done', 'Done', 'সম্পন্ন']),
    }),
    f('completed_on', 'date', t('Registered on', 'রেজিস্ট্রেশনের তারিখ')),
  ],
} satisfies EntityDefinitionInput;

export const handover = {
  key: HANDOVER_ENTITY,
  module: 'real_estate',
  table: 're_handovers',
  label: t('Handover', 'হস্তান্তর'),
  labelPlural: t('Handovers', 'হস্তান্তর'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'handover_date',
  permissionsKey: 're.handover',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  workflow: 'handover',
  fields: [
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup('real_estate.sale')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('handover_date', 'date', t('Handover date', 'হস্তান্তরের তারিখ')),
    f('outstanding', 'money', t('Still owed', 'এখনও বকেয়া')),
    f('exception_reason', 'text', t('Why with dues open', 'বকেয়া থাকতে কেন')),
    f('ready', 'boolean', t('Ready', 'প্রস্তুত')),
    f('note', 'textarea', t('Note', 'নোট')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      options: opts(
        ['in_progress', 'In progress', 'চলছে'],
        ['pending_approval', 'Waiting for approval', 'অনুমোদনের অপেক্ষায়'],
        ['done', 'Done', 'সম্পন্ন'],
      ),
    }),
    f('completed_on', 'date', t('Handed over on', 'হস্তান্তরিত')),
  ],
} satisfies EntityDefinitionInput;

const draftStates = (initial: 'draft' | 'requested') => [
  {
    key: initial,
    label: initial === 'draft' ? t('Draft', 'খসড়া') : t('Requested', 'অনুরোধকৃত'),
    color: 'neutral',
    editable: false,
  },
  {
    key: 'pending_approval',
    label: t('Waiting for approval', 'অনুমোদনের অপেক্ষায়'),
    color: 'warning',
    editable: false,
  },
  {
    key: 'approved',
    label: t('Approved', 'অনুমোদিত'),
    color: 'success',
    editable: false,
    final: true,
  },
  {
    key: 'withdrawn',
    label: t('Withdrawn', 'প্রত্যাহৃত'),
    color: 'neutral',
    editable: false,
    final: true,
  },
];

export const afterSaleWorkflows: WorkflowDefinitionInput[] = [
  {
    key: 'waiver',
    entity: WAIVER_ENTITY,
    stateField: 'status',
    initial: 'requested',
    states: draftStates('requested'),
    transitions: [
      {
        key: 'apply',
        from: ['requested'],
        to: 'approved',
        pendingState: 'pending_approval',
        label: t('Waive', 'মওকুফ করুন'),
        serviceHook: 'real_estate.waiver.apply',
        approval: {
          steps: [
            {
              name: t('Waiver approval', 'মওকুফ অনুমোদন'),
              approvers: [{ type: 'permission', value: 're.schedule.waive' }],
              rule: 'any',
              condition: {
                '>': [{ var: 'amount' }, { var: `settings.${WAIVER_APPROVAL_SETTING}` }],
              },
              slaHours: 24,
            },
          ],
        },
      },
      { key: 'withdraw', from: ['requested'], to: 'withdrawn', label: t('Withdraw', 'প্রত্যাহার') },
    ],
  },
  {
    key: 'cancellation',
    entity: CANCELLATION_ENTITY,
    stateField: 'status',
    initial: 'draft',
    states: draftStates('draft'),
    transitions: [
      {
        key: 'approve',
        from: ['draft'],
        to: 'approved',
        pendingState: 'pending_approval',
        label: t('Cancel and refund', 'বাতিল ও ফেরত'),
        serviceHook: 'real_estate.cancellation.approve',
        approval: {
          steps: [
            {
              name: t('Cancellation approval', 'বাতিলকরণ অনুমোদন'),
              approvers: [{ type: 'permission', value: 're.cancellation.approve' }],
              rule: 'any',
              slaHours: 48,
            },
          ],
        },
      },
      { key: 'withdraw', from: ['draft'], to: 'withdrawn', label: t('Withdraw', 'প্রত্যাহার') },
    ],
  },
  {
    key: 'transfer',
    entity: TRANSFER_ENTITY,
    stateField: 'status',
    initial: 'draft',
    states: draftStates('draft'),
    transitions: [
      {
        key: 'approve',
        from: ['draft'],
        to: 'approved',
        pendingState: 'pending_approval',
        label: t('Transfer', 'হস্তান্তর করুন'),
        serviceHook: 'real_estate.transfer.approve',
        approval: {
          steps: [
            {
              name: t('Transfer approval', 'হস্তান্তর অনুমোদন'),
              approvers: [{ type: 'permission', value: 're.sale.transfer' }],
              rule: 'any',
              slaHours: 48,
            },
          ],
        },
      },
      { key: 'withdraw', from: ['draft'], to: 'withdrawn', label: t('Withdraw', 'প্রত্যাহার') },
    ],
  },
  {
    key: 'handover',
    entity: HANDOVER_ENTITY,
    stateField: 'status',
    initial: 'in_progress',
    states: [
      { key: 'in_progress', label: t('In progress', 'চলছে'), color: 'neutral', editable: false },
      {
        key: 'pending_approval',
        label: t('Waiting for approval', 'অনুমোদনের অপেক্ষায়'),
        color: 'warning',
        editable: false,
      },
      { key: 'done', label: t('Done', 'সম্পন্ন'), color: 'success', editable: false, final: true },
    ],
    transitions: [
      {
        key: 'complete',
        from: ['in_progress'],
        to: 'done',
        pendingState: 'pending_approval',
        label: t('Hand over', 'হস্তান্তর করুন'),
        condition: { '==': [{ var: 'ready' }, true] },
        serviceHook: 'real_estate.handover.complete',
        approval: {
          steps: [
            {
              name: t('Handover with dues open', 'বকেয়াসহ হস্তান্তর'),
              approvers: [{ type: 'permission', value: 're.handover.approve' }],
              rule: 'any',
              condition: { '>': [{ var: 'outstanding' }, 0] },
              slaHours: 24,
            },
          ],
        },
      },
    ],
  },
];

export const afterSaleViews: ViewDefinitionInput[] = [
  {
    key: 'cancellation.list',
    entity: CANCELLATION_ENTITY,
    label: t('Cancellations', 'বাতিলকরণ'),
    type: 'table',
    columns: [
      { field: 'request_date' },
      { field: 'unit_id' },
      { field: 'party_id' },
      { field: 'paid_total', aggregate: 'sum' },
      { field: 'refundable', aggregate: 'sum' },
      { field: 'refunded', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'request_date', dir: 'desc' }],
  },
];

export const afterSaleSettings: SettingDefinition[] = [
  {
    key: LATE_FEE_SETTINGS.method,
    type: 'select',
    label: t('Late fee', 'বিলম্ব ফি'),
    help: t(
      'Charged once a month for the month before, on what stayed unpaid after the grace days.',
      'আগের মাসের জন্য মাসে একবার, গ্রেস দিনের পর অপরিশোধিত অংশের উপর।',
    ),
    options: opts(
      ['none', 'No late fee', 'বিলম্ব ফি নেই'],
      ['percent_per_month', '% of the overdue amount per month', 'প্রতি মাসে বকেয়ার %'],
      ['fixed_per_day', 'Fixed amount per day', 'প্রতিদিন নির্দিষ্ট পরিমাণ'],
    ),
    default: 'none',
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: LATE_FEE_SETTINGS.rate,
    type: 'decimal',
    label: t('Late fee % per month', 'মাসিক বিলম্ব ফি %'),
    default: '2',
    min: 0,
    max: 100,
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: LATE_FEE_SETTINGS.perDay,
    type: 'money',
    label: t('Late fee per day', 'প্রতিদিনের বিলম্ব ফি'),
    default: '0',
    min: 0,
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: LATE_FEE_SETTINGS.grace,
    type: 'int',
    label: t('Grace days', 'গ্রেস দিন'),
    default: 7,
    min: 0,
    max: 90,
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: LATE_FEE_SETTINGS.cap,
    type: 'decimal',
    label: t(
      'Most late fee per due (% of the due; 0 = no limit)',
      'কিস্তি প্রতি সর্বোচ্চ বিলম্ব ফি (%; ০ = সীমা নেই)',
    ),
    default: '10',
    min: 0,
    max: 100,
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: WAIVER_APPROVAL_SETTING,
    type: 'money',
    label: t('Waivers above this need approval', 'এর বেশি মওকুফে অনুমোদন লাগবে'),
    default: '0',
    min: 0,
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: BOUNCE_CHARGE_SETTING,
    type: 'money',
    label: t('Charge for a bounced cheque', 'চেক বাউন্স চার্জ'),
    default: '0',
    min: 0,
    vendorLocked: false,
    group: 'late_fees',
  },
  {
    key: FORFEITURE_SETTING,
    type: 'decimal',
    label: t('Forfeiture on cancellation (% of what was paid)', 'বাতিলে বাজেয়াপ্ত (পরিশোধিতের %)'),
    default: '10',
    min: 0,
    max: 100,
    vendorLocked: false,
    group: 'cancellation',
  },
  {
    key: ADMIN_FEE_SETTING,
    type: 'money',
    label: t('Cancellation admin fee', 'বাতিলকরণ প্রশাসনিক ফি'),
    default: '0',
    min: 0,
    vendorLocked: false,
    group: 'cancellation',
  },
  {
    key: TRANSFER_FEE_SETTING,
    type: 'money',
    label: t('Transfer fee', 'হস্তান্তর ফি'),
    default: '0',
    min: 0,
    vendorLocked: false,
    group: 'cancellation',
  },
  {
    key: REVENUE_SETTING,
    type: 'select',
    label: t('Sale revenue is recognised', 'বিক্রয় আয় স্বীকৃত হয়'),
    options: opts(
      ['on_handover', 'On handover', 'হস্তান্তরে'],
      ['on_registration', 'On registration', 'রেজিস্ট্রেশনে'],
      ['manual', 'By the accountant (manual journal)', 'হিসাবরক্ষকের জার্নালে'],
    ),
    default: 'on_handover',
    vendorLocked: false,
    group: 'cancellation',
  },
];
