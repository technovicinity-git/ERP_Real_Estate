// Real-estate metadata for agents & commissions and construction (08-MODULES/real-estate.md §4,
// §5; P5-13, P5-14): commission rules with their payout stages (edited in the generic forms),
// commissions with one line per stage (made by the commission service, read here), construction
// progress entries (recorded on the Construction screen, read here) and list views.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  ViewDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
const ro = { readOnly: true } as const;
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (entity: string) => ({ lookup: { entity } });

export const TRIGGER_OPTIONS = opts(
  ['booking_confirmed', 'When the booking is confirmed', 'বুকিং নিশ্চিত হলে'],
  ['sale_made', 'When the sale is made', 'বিক্রয় হলে'],
  ['collection_percent', 'When this % of the price is collected', 'মূল্যের এই % আদায় হলে'],
);
export const WORK_PACKAGE_OPTIONS = opts(
  ['piling', 'Piling', 'পাইলিং'],
  ['foundation', 'Foundation', 'ফাউন্ডেশন'],
  ['structure', 'Structure (frame)', 'কাঠামো'],
  ['roof_casting', 'Roof casting', 'ছাদ ঢালাই'],
  ['brickwork', 'Brickwork', 'ইটের কাজ'],
  ['plaster', 'Plaster', 'প্লাস্টার'],
  ['electrical', 'Electrical', 'বৈদ্যুতিক'],
  ['plumbing', 'Plumbing', 'প্লাম্বিং'],
  ['lift', 'Lift', 'লিফট'],
  ['finishing', 'Finishing', 'ফিনিশিং'],
  ['external', 'External works', 'বহিরাঙ্গন কাজ'],
);

export const commissionRuleStage = {
  key: 'real_estate.commission_rule_stage',
  module: 'real_estate',
  table: 're_commission_rule_stages',
  label: t('Payout stage', 'পরিশোধের ধাপ'),
  labelPlural: t('Payout stages', 'পরিশোধের ধাপ'),
  scope: 'company',
  kind: 'child',
  titleField: 'trigger',
  permissionsKey: 're.commission',
  fields: [
    f('rule_id', 'lookup', t('Rule', 'নিয়ম'), lookup('real_estate.commission_rule')),
    f('seq', 'int', t('Order', 'ক্রম'), { default: 1, validation: { min: 1, max: 20 } }),
    f('trigger', 'select', t('Earned', 'অর্জিত হয়'), {
      required: true,
      default: 'booking_confirmed',
      options: TRIGGER_OPTIONS,
    }),
    f('threshold_percent', 'decimal', t('Collected %', 'আদায় %'), {
      validation: { min: 0, max: 100 },
      hidden: { '!=': [{ var: 'trigger' }, 'collection_percent'] },
      required: { '==': [{ var: 'trigger' }, 'collection_percent'] },
    }),
    f('share_percent', 'decimal', t('Share %', 'অংশ %'), {
      required: true,
      validation: { min: 0, max: 100 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const commissionRule = {
  key: 'real_estate.commission_rule',
  module: 'real_estate',
  table: 're_commission_rules',
  label: t('Commission rule', 'কমিশনের নিয়ম'),
  labelPlural: t('Commission rules', 'কমিশনের নিয়ম'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['name'],
  permissionsKey: 're.commission',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.commissionRule],
  children: [
    { key: 'stages', entity: 'real_estate.commission_rule_stage', parentField: 'rule_id' },
  ],
  fields: [
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f(
      'project_id',
      'lookup',
      t('Project (empty: all)', 'প্রকল্প (খালি: সব)'),
      lookup('real_estate.project'),
    ),
    f(
      'agent_id',
      'lookup',
      t('Agent (empty: any)', 'এজেন্ট (খালি: যে কেউ)'),
      lookup('core_admin.party'),
    ),
    f('basis', 'select', t('Commission', 'কমিশন'), {
      required: true,
      default: 'percent',
      options: opts(
        ['percent', '% of the net price', 'নিট মূল্যের %'],
        ['per_sft', 'Taka per sft', 'প্রতি বর্গফুটে টাকা'],
        ['fixed', 'Fixed amount', 'নির্দিষ্ট পরিমাণ'],
      ),
    }),
    f('value', 'decimal', t('Rate / amount', 'হার / পরিমাণ'), {
      required: true,
      validation: { min: 0 },
    }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
    f('stages', 'table', t('Paid out in stages', 'ধাপে পরিশোধ'), {
      table: { entity: 'real_estate.commission_rule_stage', parentField: 'rule_id' },
      help: t('Shares add up to 100%.', 'অংশের যোগফল ১০০%।'),
    }),
  ],
} satisfies EntityDefinitionInput;

export const commissionLine = {
  key: 'real_estate.commission_line',
  module: 'real_estate',
  table: 're_commission_lines',
  label: t('Commission stage', 'কমিশনের ধাপ'),
  labelPlural: t('Commission stages', 'কমিশনের ধাপ'),
  scope: 'company',
  kind: 'child',
  titleField: 'trigger',
  permissionsKey: 're.commission',
  fields: [
    f('commission_id', 'lookup', t('Commission', 'কমিশন'), {
      ...ro,
      ...lookup('real_estate.commission'),
    }),
    f('seq', 'int', t('No.', 'নং'), ro),
    f('trigger', 'select', t('Earned', 'অর্জিত হয়'), { ...ro, options: TRIGGER_OPTIONS }),
    f('share_percent', 'decimal', t('Share %', 'অংশ %'), ro),
    f('amount', 'money', t('Amount', 'পরিমাণ'), ro),
    f('status', 'select', t('Status', 'অবস্থা'), {
      ...ro,
      options: opts(
        ['pending', 'Not earned yet', 'এখনও অর্জিত নয়'],
        ['earned', 'Earned', 'অর্জিত'],
        ['paid', 'Paid', 'পরিশোধিত'],
        ['cancelled', 'Cancelled', 'বাতিল'],
      ),
    }),
    f('earned_on', 'date', t('Earned on', 'অর্জনের তারিখ'), ro),
    f('paid_on', 'date', t('Paid on', 'পরিশোধের তারিখ'), ro),
  ],
} satisfies EntityDefinitionInput;

export const commission = {
  key: 'real_estate.commission',
  module: 'real_estate',
  table: 're_commissions',
  label: t('Commission', 'কমিশন'),
  labelPlural: t('Commissions', 'কমিশন'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'total',
  permissionsKey: 're.commission',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  children: [{ key: 'lines', entity: 'real_estate.commission_line', parentField: 'commission_id' }],
  fields: [
    f('agent_id', 'lookup', t('Agent', 'এজেন্ট'), { ...ro, ...lookup('core_admin.party') }),
    f('booking_id', 'lookup', t('Booking', 'বুকিং'), { ...ro, ...lookup('real_estate.booking') }),
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), { ...ro, ...lookup('real_estate.sale') }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), { ...ro, ...lookup('real_estate.project') }),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), { ...ro, ...lookup('real_estate.unit') }),
    f('total', 'money', t('Commission', 'কমিশন'), ro),
    f('earned', 'money', t('Earned', 'অর্জিত'), ro),
    f('paid', 'money', t('Paid', 'পরিশোধিত'), ro),
    f('status', 'select', t('Status', 'অবস্থা'), {
      ...ro,
      options: opts(['active', 'Active', 'সক্রিয়'], ['cancelled', 'Cancelled', 'বাতিল']),
    }),
    f('lines', 'table', t('Stages', 'ধাপ'), {
      ...ro,
      table: { entity: 'real_estate.commission_line', parentField: 'commission_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const constructionProgress = {
  key: 'real_estate.construction_progress',
  module: 'real_estate',
  table: 're_construction_progress',
  label: t('Construction progress', 'নির্মাণ অগ্রগতি'),
  labelPlural: t('Construction progress', 'নির্মাণ অগ্রগতি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'work_package',
  permissionsKey: 're.construction',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), { ...ro, ...lookup('real_estate.project') }),
    f('building_id', 'lookup', t('Building', 'ভবন'), { ...ro, ...lookup('real_estate.building') }),
    f('work_package', 'select', t('Work', 'কাজ'), { ...ro, options: WORK_PACKAGE_OPTIONS }),
    f('percent', 'decimal', t('Done %', 'সম্পন্ন %'), ro),
    f('progress_date', 'date', t('Date', 'তারিখ'), ro),
    f('note', 'text', t('Note', 'নোট'), ro),
  ],
} satisfies EntityDefinitionInput;

export const agentViews: ViewDefinitionInput[] = [
  {
    key: 'commission_rule.list',
    entity: 'real_estate.commission_rule',
    label: t('Commission rules', 'কমিশনের নিয়ম'),
    type: 'table',
    columns: [
      { field: 'name' },
      { field: 'project_id' },
      { field: 'agent_id' },
      { field: 'basis' },
      { field: 'value' },
      { field: 'active' },
    ],
    quickFilters: ['project_id', 'active'],
  },
  {
    key: 'commission.list',
    entity: 'real_estate.commission',
    label: t('Commissions', 'কমিশন'),
    type: 'table',
    columns: [
      { field: 'agent_id' },
      { field: 'project_id' },
      { field: 'unit_id' },
      { field: 'sale_id' },
      { field: 'total', aggregate: 'sum' },
      { field: 'earned', aggregate: 'sum' },
      { field: 'paid', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['agent_id', 'project_id', 'status'],
  },
];
