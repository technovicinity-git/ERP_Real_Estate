// CRM base metadata (08-MODULES/crm.md; P5-05): leads with activities and site visits, sources, lost
// reasons and web capture keys; the lead list, the pipeline kanban (lanes = lead status) and the
// follow-up list. The client's consultant may relabel and extend all of it in Studio.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
} from '@nexus/core-metadata';

import { CRM_HOOK_KEYS } from './hooks.js';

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

export const LEAD_STATUS_OPTIONS = [
  { value: 'new', label: t('New', 'নতুন'), color: 'info' },
  { value: 'contacted', label: t('Contacted', 'যোগাযোগ হয়েছে'), color: 'neutral' },
  {
    value: 'site_visit_scheduled',
    label: t('Site visit scheduled', 'সাইট ভিজিট নির্ধারিত'),
    color: 'warning',
  },
  { value: 'visited', label: t('Visited', 'ভিজিট হয়েছে'), color: 'warning' },
  { value: 'negotiating', label: t('Negotiating', 'আলোচনা চলছে'), color: 'warning' },
  { value: 'won', label: t('Won', 'সফল'), color: 'success' },
  { value: 'lost', label: t('Lost', 'হারানো'), color: 'danger' },
];

export const source = {
  key: 'crm.source',
  module: 'crm',
  table: 'crm_sources',
  label: t('Lead source', 'লিডের উৎস'),
  labelPlural: t('Lead sources', 'লিডের উৎস'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'crm.source',
  auditLevel: 'changes',
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[0-9A-Za-z_-]+$' },
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 80 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 80 } }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
  ],
} satisfies EntityDefinitionInput;

export const lostReason = {
  key: 'crm.lost_reason',
  module: 'crm',
  table: 'crm_lost_reasons',
  label: t('Lost reason', 'হারানোর কারণ'),
  labelPlural: t('Lost reasons', 'হারানোর কারণ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['name', 'name_bn'],
  permissionsKey: 'crm.source',
  auditLevel: 'changes',
  fields: [
    f('name', 'text', t('Reason', 'কারণ'), { required: true, validation: { maxLength: 120 } }),
    f('name_bn', 'text', t('Reason (Bangla)', 'কারণ (বাংলা)'), { validation: { maxLength: 120 } }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
  ],
} satisfies EntityDefinitionInput;

export const activity = {
  key: 'crm.activity',
  module: 'crm',
  table: 'crm_activities',
  label: t('Activity', 'কার্যক্রম'),
  labelPlural: t('Activities', 'কার্যক্রম'),
  scope: 'company',
  kind: 'child',
  titleField: 'summary',
  permissionsKey: 'crm.lead',
  fields: [
    f('lead_id', 'lookup', t('Lead', 'লিড'), lookup('crm.lead')),
    f('activity_type', 'select', t('Type', 'ধরন'), {
      required: true,
      default: 'call',
      options: opts(
        ['call', 'Call', 'কল'],
        ['sms', 'SMS', 'এসএমএস'],
        ['email', 'E-mail', 'ই-মেইল'],
        ['meeting', 'Meeting', 'সাক্ষাৎ'],
        ['whatsapp', 'WhatsApp', 'হোয়াটসঅ্যাপ'],
        ['note', 'Note', 'নোট'],
        ['web', 'Web enquiry', 'ওয়েব অনুসন্ধান'],
      ),
    }),
    f('happened_at', 'datetime', t('When', 'কখন'), { required: true }),
    f('summary', 'text', t('What happened', 'কী হয়েছে'), {
      required: true,
      validation: { maxLength: 2000 },
    }),
    f('outcome', 'text', t('Outcome', 'ফলাফল'), { validation: { maxLength: 500 } }),
    f('next_follow_up', 'date', t('Next follow-up', 'পরবর্তী ফলো-আপ')),
  ],
} satisfies EntityDefinitionInput;

export const siteVisit = {
  key: 'crm.site_visit',
  module: 'crm',
  table: 'crm_site_visits',
  label: t('Site visit', 'সাইট ভিজিট'),
  labelPlural: t('Site visits', 'সাইট ভিজিট'),
  scope: 'company',
  kind: 'child',
  titleField: 'scheduled_at',
  permissionsKey: 'crm.lead',
  fields: [
    f('lead_id', 'lookup', t('Lead', 'লিড'), lookup('crm.lead')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('scheduled_at', 'datetime', t('Visit at', 'ভিজিটের সময়'), { required: true }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      default: 'scheduled',
      options: opts(
        ['scheduled', 'Scheduled', 'নির্ধারিত'],
        ['done', 'Done', 'সম্পন্ন'],
        ['no_show', 'Did not come', 'আসেননি'],
        ['cancelled', 'Cancelled', 'বাতিল'],
      ),
    }),
    f('feedback', 'text', t('Feedback', 'মতামত'), { validation: { maxLength: 1000 } }),
  ],
} satisfies EntityDefinitionInput;

export const lead = {
  key: 'crm.lead',
  module: 'crm',
  table: 'crm_leads',
  label: t('Lead', 'লিড'),
  labelPlural: t('Leads', 'লিড'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'name',
  searchFields: ['name', 'phone', 'email'],
  permissionsKey: 'crm.lead',
  auditLevel: 'changes',
  hooks: [CRM_HOOK_KEYS.lead],
  children: [
    { key: 'activities', entity: 'crm.activity', parentField: 'lead_id' },
    { key: 'site_visits', entity: 'crm.site_visit', parentField: 'lead_id' },
  ],
  fields: [
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 160 } }),
    f('phone', 'phone', t('Phone', 'ফোন'), {
      required: true,
      help: t('One lead per phone number.', 'প্রতি ফোন নম্বরে একটি লিড।'),
    }),
    f('email', 'email', t('E-mail', 'ই-মেইল')),
    f('source_id', 'lookup', t('Source', 'উৎস'), lookup('crm.source')),
    f(
      'project_id',
      'lookup',
      t('Interested in project', 'আগ্রহী প্রকল্প'),
      lookup('real_estate.project'),
    ),
    f('unit_type', 'select', t('Unit type', 'ইউনিটের ধরন'), {
      options: opts(
        ['flat', 'Flat', 'ফ্ল্যাট'],
        ['duplex', 'Duplex', 'ডুপ্লেক্স'],
        ['penthouse', 'Penthouse', 'পেন্টহাউস'],
        ['plot', 'Plot', 'প্লট'],
        ['shop', 'Shop', 'দোকান'],
        ['office', 'Office', 'অফিস'],
      ),
    }),
    f('budget_min', 'money', t('Budget from', 'বাজেট থেকে'), { validation: { min: 0 } }),
    f('budget_max', 'money', t('Budget to', 'বাজেট পর্যন্ত'), { validation: { min: 0 } }),
    f('preferences', 'textarea', t('Preferences', 'পছন্দ'), { validation: { maxLength: 1000 } }),
    f('assigned_to', 'lookup', t('Salesperson', 'বিক্রয়কর্মী'), lookup('core_admin.party')),
    f('status', 'select', t('Stage', 'ধাপ'), {
      required: true,
      default: 'new',
      options: LEAD_STATUS_OPTIONS,
    }),
    f('lost_reason_id', 'lookup', t('Lost because', 'হারানোর কারণ'), {
      ...lookup('crm.lost_reason'),
      hidden: { '!=': [{ var: 'status' }, 'lost'] },
      required: { '==': [{ var: 'status' }, 'lost'] },
    }),
    f('lost_note', 'text', t('Lost note', 'হারানোর নোট'), {
      validation: { maxLength: 500 },
      hidden: { '!=': [{ var: 'status' }, 'lost'] },
    }),
    f('next_follow_up', 'date', t('Next follow-up', 'পরবর্তী ফলো-আপ')),
    f('party_id', 'lookup', t('Customer', 'গ্রাহক'), {
      readOnly: true,
      ...lookup('core_admin.party'),
    }),
    f('booking_id', 'lookup', t('Booking', 'বুকিং'), {
      readOnly: true,
      ...lookup('real_estate.booking'),
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
    f('activities', 'table', t('Activities', 'কার্যক্রম'), {
      table: { entity: 'crm.activity', parentField: 'lead_id' },
    }),
    f('site_visits', 'table', t('Site visits', 'সাইট ভিজিট'), {
      table: { entity: 'crm.site_visit', parentField: 'lead_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const captureKey = {
  key: 'crm.capture_key',
  module: 'crm',
  table: 'crm_capture_keys',
  label: t('Lead capture key', 'লিড সংগ্রহের কী'),
  labelPlural: t('Lead capture keys', 'লিড সংগ্রহের কী'),
  scope: 'company',
  kind: 'master',
  titleField: 'label',
  searchFields: ['label', 'key_prefix'],
  permissionsKey: 'crm.capture_key',
  auditLevel: 'changes',
  hooks: [CRM_HOOK_KEYS.captureKey],
  fields: [
    f('label', 'text', t('Used by', 'ব্যবহার'), { required: true, validation: { maxLength: 80 } }),
    f('key_prefix', 'text', t('Key starts', 'কী-এর শুরু'), { readOnly: true }),
    f('source_id', 'lookup', t('Source of its leads', 'লিডের উৎস'), lookup('crm.source')),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
    f('last_used_at', 'datetime', t('Last used', 'সর্বশেষ ব্যবহার'), { readOnly: true }),
    f('use_count', 'int', t('Enquiries', 'অনুসন্ধান'), { readOnly: true, default: 0 }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [lead, activity, siteVisit, source, lostReason, captureKey];

const section = (key: string, fields: string[], columns: 1 | 2 = 2) => ({
  key,
  columns,
  items: fields.map((field) => ({ field })),
});

export const forms: FormDefinitionInput[] = [
  {
    key: 'lead.default',
    entity: 'crm.lead',
    label: t('Lead', 'লিড'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Lead', 'লিড'),
          sections: [
            section('contact', ['name', 'phone', 'email', 'source_id', 'assigned_to', 'status']),
            section('lost', ['lost_reason_id', 'lost_note']),
            section('interest', [
              'project_id',
              'unit_type',
              'budget_min',
              'budget_max',
              'next_follow_up',
              'party_id',
              'booking_id',
            ]),
            section('notes', ['preferences', 'notes'], 1),
          ],
        },
        {
          key: 'activities',
          label: t('Activities', 'কার্যক্রম'),
          sections: [section('activities', ['activities', 'site_visits'], 1)],
        },
      ],
    },
  },
  {
    key: 'capture_key.default',
    entity: 'crm.capture_key',
    label: t('Lead capture key', 'লিড সংগ্রহের কী'),
    mode: ['edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Lead capture key', 'লিড সংগ্রহের কী'),
          sections: [
            section('main', [
              'label',
              'key_prefix',
              'source_id',
              'active',
              'last_used_at',
              'use_count',
            ]),
          ],
        },
      ],
    },
  },
];

const leadColumns = [
  { field: 'name' },
  { field: 'phone' },
  { field: 'project_id' },
  { field: 'source_id' },
  { field: 'next_follow_up' },
  { field: 'status' },
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'lead.list',
    entity: 'crm.lead',
    label: t('All leads', 'সব লিড'),
    type: 'table',
    columns: leadColumns,
    quickFilters: ['status', 'source_id', 'project_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'lead.pipeline',
    entity: 'crm.lead',
    label: t('Pipeline', 'পাইপলাইন'),
    type: 'kanban',
    kanbanField: 'status',
    columns: [
      { field: 'name' },
      { field: 'phone' },
      { field: 'project_id' },
      { field: 'next_follow_up' },
    ],
    quickFilters: ['source_id', 'project_id'],
    sort: [{ field: 'next_follow_up', dir: 'asc' }],
    pageSize: 200,
  },
  {
    key: 'lead.follow_up',
    entity: 'crm.lead',
    label: t('Follow-ups', 'ফলো-আপ'),
    type: 'table',
    columns: leadColumns,
    filters: {
      and: [
        { field: 'next_follow_up', op: 'not_null' },
        { field: 'status', op: 'nin', value: ['won', 'lost'] },
      ],
    },
    sort: [{ field: 'next_follow_up', dir: 'asc' }],
  },
  {
    key: 'source.list',
    entity: 'crm.source',
    label: t('Lead sources', 'লিডের উৎস'),
    type: 'table',
    columns: [{ field: 'code' }, { field: 'name' }, { field: 'active' }],
  },
  {
    key: 'lost_reason.list',
    entity: 'crm.lost_reason',
    label: t('Lost reasons', 'হারানোর কারণ'),
    type: 'table',
    columns: [{ field: 'name' }, { field: 'active' }],
  },
  {
    key: 'capture_key.list',
    entity: 'crm.capture_key',
    label: t('Lead capture keys', 'লিড সংগ্রহের কী'),
    type: 'table',
    columns: [
      { field: 'label' },
      { field: 'key_prefix' },
      { field: 'source_id' },
      { field: 'last_used_at' },
      { field: 'use_count' },
      { field: 'active' },
    ],
  },
];
