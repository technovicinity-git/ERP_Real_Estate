// Real-estate metadata for bookings and payment plans (08-MODULES/real-estate.md §2.6, §3.2–§3.4;
// P5-07, P5-08): the booking entity (written only by the booking wizard's endpoints, read through
// the generic API), its workflow with the discount approval, payment plan templates with their
// lines, project milestones, list views and the approval settings.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import {
  BOOKING_ENTITY,
  CUSTOM_SCHEDULE_APPROVAL_SETTING,
  DISCOUNT_APPROVAL_SETTING,
} from './booking-service.js';
import { HOOK_KEYS } from './hooks.js';
import { WORK_PACKAGE_OPTIONS } from './metadata-agents.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (entity: string) => ({ lookup: { entity } });
const ro = { readOnly: true } as const;

export const BOOKING_STATUS_OPTIONS = [
  { value: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral' },
  {
    value: 'pending_approval',
    label: t('Waiting for approval', 'অনুমোদনের অপেক্ষায়'),
    color: 'warning',
  },
  { value: 'confirmed', label: t('Confirmed', 'নিশ্চিত'), color: 'success' },
  { value: 'converted', label: t('Sold', 'বিক্রীত'), color: 'info' },
  { value: 'cancelled', label: t('Cancelled', 'বাতিল'), color: 'danger' },
];

export const booking = {
  key: BOOKING_ENTITY,
  module: 'real_estate',
  table: 're_bookings',
  label: t('Booking', 'বুকিং'),
  labelPlural: t('Bookings', 'বুকিং'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no'],
  permissionsKey: 're.booking',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.booking],
  workflow: 'booking',
  fields: [
    f('doc_no', 'text', t('Booking no.', 'বুকিং নং'), ro),
    f('booking_date', 'date', t('Date', 'তারিখ'), ro),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), { ...ro, ...lookup('real_estate.project') }),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), { ...ro, ...lookup('real_estate.unit') }),
    f('party_id', 'lookup', t('Applicant', 'আবেদনকারী'), { ...ro, ...lookup('core_admin.party') }),
    f('unit_price', 'money', t('Price', 'মূল্য'), ro),
    f('discount_amount', 'money', t('Discount', 'ছাড়'), ro),
    f('discount_reason', 'text', t('Discount reason', 'ছাড়ের কারণ'), ro),
    f('amount', 'money', t('Net price', 'নিট মূল্য'), ro),
    f('booking_money', 'money', t('Booking money', 'বুকিং মানি'), ro),
    f('plan_id', 'lookup', t('Payment plan', 'পেমেন্ট প্ল্যান'), {
      ...ro,
      ...lookup('real_estate.payment_plan'),
    }),
    f('schedule_custom', 'boolean', t('Edited schedule', 'সম্পাদিত সূচি'), ro),
    f('documents_missing', 'boolean', t('Documents missing', 'কাগজপত্র বাকি'), ro),
    f('ready', 'boolean', t('Checked', 'যাচাইকৃত'), ro),
    f('status', 'select', t('Status', 'অবস্থা'), {
      ...ro,
      default: 'draft',
      options: BOOKING_STATUS_OPTIONS,
    }),
    f('note', 'textarea', t('Note', 'নোট'), ro),
    f('cancel_reason', 'text', t('Cancel reason', 'বাতিলের কারণ'), ro),
    f('agent_id', 'lookup', t('Agent', 'এজেন্ট'), { ...ro, ...lookup('core_admin.party') }),
  ],
} satisfies EntityDefinitionInput;

export const paymentPlanItem = {
  key: 'real_estate.payment_plan_item',
  module: 'real_estate',
  table: 're_payment_plan_items',
  label: t('Plan line', 'প্ল্যানের লাইন'),
  labelPlural: t('Plan lines', 'প্ল্যানের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_type',
  permissionsKey: 're.payment_plan',
  fields: [
    f('plan_id', 'lookup', t('Plan', 'প্ল্যান'), lookup('real_estate.payment_plan')),
    f('seq', 'int', t('Order', 'ক্রম'), { default: 0, validation: { min: 0, max: 999 } }),
    f('item_type', 'select', t('Due', 'কিস্তি'), {
      required: true,
      default: 'installment',
      options: opts(
        ['booking_money', 'Booking money', 'বুকিং মানি'],
        ['down_payment', 'Down payment', 'ডাউন পেমেন্ট'],
        ['installment', 'Installments', 'কিস্তি'],
        ['milestone', 'At a milestone', 'মাইলফলকে'],
        ['charge', 'Charge', 'চার্জ'],
      ),
    }),
    f('basis', 'select', t('Basis', 'ভিত্তি'), {
      required: true,
      default: 'percent',
      options: opts(
        ['percent', '% of price', 'মূল্যের %'],
        ['fixed', 'Fixed amount', 'নির্দিষ্ট পরিমাণ'],
        ['actual', 'Actual charge', 'প্রকৃত চার্জ'],
      ),
    }),
    f('value', 'decimal', t('Value', 'মান'), {
      precision: 4,
      default: '0',
      validation: { min: 0 },
    }),
    f('count', 'int', t('Number of installments', 'কিস্তির সংখ্যা'), {
      validation: { min: 1, max: 360 },
    }),
    f('frequency', 'select', t('Every', 'প্রতি'), {
      options: opts(
        ['monthly', 'Month', 'মাস'],
        ['quarterly', 'Quarter', 'ত্রৈমাসিক'],
        ['half_yearly', 'Six months', 'ছয় মাস'],
        ['yearly', 'Year', 'বছর'],
      ),
    }),
    f('offset_days', 'int', t('Days after booking', 'বুকিংয়ের পর দিন'), {
      default: 0,
      validation: { min: 0, max: 7300 },
    }),
    f('milestone_key', 'text', t('Milestone', 'মাইলফলক'), {
      validation: { maxLength: 60, pattern: '^[a-z][a-z0-9_]*$' },
    }),
    f('charge_key', 'select', t('Charge', 'চার্জ'), {
      options: opts(
        ['parking', 'Parking', 'পার্কিং'],
        ['utility', 'Utility', 'ইউটিলিটি'],
        ['other', 'Other charges', 'অন্যান্য চার্জ'],
      ),
    }),
    f('label', 'text', t('Shown as', 'দেখাবে'), { validation: { maxLength: 80 } }),
  ],
} satisfies EntityDefinitionInput;

export const paymentPlan = {
  key: 'real_estate.payment_plan',
  module: 'real_estate',
  table: 're_payment_plans',
  label: t('Payment plan', 'পেমেন্ট প্ল্যান'),
  labelPlural: t('Payment plans', 'পেমেন্ট প্ল্যান'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 're.payment_plan',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.paymentPlan],
  children: [{ key: 'items', entity: 'real_estate.payment_plan_item', parentField: 'plan_id' }],
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[0-9A-Za-z_-]+$' },
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 120 } }),
    f('project_id', 'lookup', t('Only for project', 'শুধু এই প্রকল্পে'), {
      help: t('Empty: offered in every project.', 'খালি: সব প্রকল্পে দেখাবে।'),
      ...lookup('real_estate.project'),
    }),
    f('rounding', 'select', t('Round dues to', 'কিস্তি রাউন্ড'), {
      default: 'nearest_100',
      options: opts(
        ['none', 'Paisa', 'পয়সা'],
        ['nearest_1', '1 taka', '১ টাকা'],
        ['nearest_10', '10 taka', '১০ টাকা'],
        ['nearest_100', '100 taka', '১০০ টাকা'],
        ['nearest_1000', '1,000 taka', '১,০০০ টাকা'],
      ),
    }),
    f('remainder_to', 'select', t('Rounding difference goes to', 'রাউন্ডিংয়ের পার্থক্য যাবে'), {
      default: 'last',
      options: opts(['last', 'Last due', 'শেষ কিস্তিতে'], ['first', 'First due', 'প্রথম কিস্তিতে']),
    }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
    f('description', 'textarea', t('Description', 'বিবরণ'), { validation: { maxLength: 1000 } }),
    f('items', 'table', t('Lines', 'লাইন'), {
      help: t(
        'Percent lines must add up to 100% of the price after fixed lines and charges.',
        'নির্দিষ্ট লাইন ও চার্জ বাদে মূল্যের ১০০% হতে হবে শতাংশ লাইনগুলো মিলিয়ে।',
      ),
      table: { entity: 'real_estate.payment_plan_item', parentField: 'plan_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const projectMilestone = {
  key: 'real_estate.project_milestone',
  module: 'real_estate',
  table: 're_project_milestones',
  label: t('Milestone', 'মাইলফলক'),
  labelPlural: t('Milestones', 'মাইলফলক'),
  scope: 'company',
  kind: 'child',
  titleField: 'name',
  permissionsKey: 're.project',
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('key', 'text', t('Key', 'কী'), {
      required: true,
      validation: { maxLength: 60, pattern: '^[a-z][a-z0-9_]*$' },
      help: t(
        'As used in payment plans (e.g. roof_casting).',
        'পেমেন্ট প্ল্যানে যেমন (যেমন roof_casting)।',
      ),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 120 } }),
    f('expected_on', 'date', t('Expected', 'প্রত্যাশিত')),
    f('reached_on', 'date', t('Reached', 'অর্জিত'), {
      readOnly: true,
      help: t('Set with “Milestone reached”.', '“মাইলফলক অর্জিত” দিয়ে সেট হয়।'),
    }),
    // P5-14: reached by itself when construction progress meets the trigger.
    f('work_package', 'select', t('Reached when', 'অর্জিত হয় যখন'), {
      options: WORK_PACKAGE_OPTIONS,
      help: t(
        'The work whose progress reaches this milestone (empty: by hand).',
        'যে কাজের অগ্রগতিতে মাইলফলক অর্জিত হয় (খালি: হাতে)।',
      ),
    }),
    f('trigger_percent', 'decimal', t('is done %', 'সম্পন্ন %'), {
      validation: { min: 0, max: 100 },
      required: { '!=': [{ var: 'work_package' }, null] },
    }),
    f(
      'building_id',
      'lookup',
      t('In building (empty: all)', 'ভবনে (খালি: সব)'),
      lookup('real_estate.building'),
    ),
  ],
} satisfies EntityDefinitionInput;

export const bookingWorkflow: WorkflowDefinitionInput = {
  key: 'booking',
  entity: BOOKING_ENTITY,
  stateField: 'status',
  initial: 'draft',
  states: [
    { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
    {
      key: 'pending_approval',
      label: t('Waiting for approval', 'অনুমোদনের অপেক্ষায়'),
      color: 'warning',
      editable: false,
    },
    { key: 'confirmed', label: t('Confirmed', 'নিশ্চিত'), color: 'success', editable: false },
    {
      key: 'converted',
      label: t('Sold', 'বিক্রীত'),
      color: 'info',
      editable: false,
      final: true,
    },
    {
      key: 'cancelled',
      label: t('Cancelled', 'বাতিল'),
      color: 'danger',
      editable: false,
      final: true,
    },
  ],
  transitions: [
    {
      key: 'confirm',
      from: ['draft'],
      to: 'confirmed',
      pendingState: 'pending_approval',
      label: t('Confirm booking', 'বুকিং নিশ্চিত করুন'),
      // The wizard checks the draft first (POST …/ready); the hook re-checks everything.
      condition: { '==': [{ var: 'ready' }, true] },
      serviceHook: 'real_estate.booking.confirm',
      approval: {
        steps: [
          {
            name: t('Discount approval', 'ছাড়ের অনুমোদন'),
            approvers: [{ type: 'permission', value: 're.booking.approve' }],
            rule: 'any',
            condition: {
              or: [
                {
                  '>': [
                    { var: 'discount_amount' },
                    { var: `settings.${DISCOUNT_APPROVAL_SETTING}` },
                  ],
                },
                {
                  and: [
                    { '==': [{ var: 'schedule_custom' }, true] },
                    { '==': [{ var: `settings.${CUSTOM_SCHEDULE_APPROVAL_SETTING}` }, true] },
                  ],
                },
              ],
            },
            slaHours: 24,
          },
        ],
      },
    },
    {
      key: 'convert',
      from: ['confirmed'],
      to: 'converted',
      label: t('Make the sale', 'বিক্রয় করুন'),
      serviceHook: 'real_estate.booking.convert',
    },
    {
      key: 'cancel',
      from: ['draft', 'confirmed'],
      to: 'cancelled',
      label: t('Cancel booking', 'বুকিং বাতিল'),
      requireComment: true,
      serviceHook: 'real_estate.booking.cancel',
    },
  ],
};

export const bookingForms: FormDefinitionInput[] = [
  {
    key: 'booking.default',
    entity: BOOKING_ENTITY,
    label: t('Booking', 'বুকিং'),
    mode: ['view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Booking', 'বুকিং'),
          sections: [
            {
              key: 'main',
              columns: 2,
              items: [
                'doc_no',
                'booking_date',
                'project_id',
                'unit_id',
                'party_id',
                'status',
                'unit_price',
                'discount_amount',
                'amount',
                'booking_money',
                'plan_id',
              ].map((field) => ({ field })),
            },
          ],
        },
      ],
    },
  },
  {
    key: 'payment_plan.default',
    entity: 'real_estate.payment_plan',
    label: t('Payment plan', 'পেমেন্ট প্ল্যান'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Payment plan', 'পেমেন্ট প্ল্যান'),
          sections: [
            {
              key: 'main',
              columns: 2,
              items: [
                'code',
                'name',
                'name_bn',
                'project_id',
                'rounding',
                'remainder_to',
                'active',
              ].map((field) => ({ field })),
            },
            { key: 'lines', columns: 1, items: [{ field: 'items' }, { field: 'description' }] },
          ],
        },
      ],
    },
  },
];

export const bookingViews: ViewDefinitionInput[] = [
  {
    key: 'booking.list',
    entity: BOOKING_ENTITY,
    label: t('Bookings', 'বুকিং'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'booking_date' },
      { field: 'project_id' },
      { field: 'unit_id' },
      { field: 'party_id' },
      { field: 'amount', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'booking_date', dir: 'desc' }],
  },
  {
    key: 'payment_plan.list',
    entity: 'real_estate.payment_plan',
    label: t('Payment plans', 'পেমেন্ট প্ল্যান'),
    type: 'table',
    columns: [{ field: 'code' }, { field: 'name' }, { field: 'project_id' }, { field: 'active' }],
    quickFilters: ['active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
];

export const bookingSettings: SettingDefinition[] = [
  {
    key: DISCOUNT_APPROVAL_SETTING,
    type: 'money',
    label: t('Discount above this needs approval', 'এর বেশি ছাড়ে অনুমোদন লাগবে'),
    help: t(
      'Holders of “Approve bookings” approve it in their inbox.',
      '“বুকিং অনুমোদন” অনুমতিধারীরা ইনবক্সে অনুমোদন করেন।',
    ),
    default: '100000',
    min: 0,
    vendorLocked: false,
    group: 'bookings',
  },
  {
    key: CUSTOM_SCHEDULE_APPROVAL_SETTING,
    type: 'boolean',
    label: t('An edited schedule needs approval', 'সম্পাদিত সূচিতে অনুমোদন লাগবে'),
    default: true,
    vendorLocked: false,
    group: 'bookings',
  },
];
