// Group housing base metadata (08-MODULES/group-housing.md §1–§2, §4 roster; P5b-02, P5b-03):
// entities over the module's tables, forms with the coded land units grid (`gh.LandUnits`) and
// Group builder (`gh.GroupBuilder`), list views and the stay-or-exit decision workflow. Unit
// status, counts, membership and the roster are the service's: read-only here.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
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
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (entity: string, displayField?: string) => ({
  lookup: { entity, ...(displayField ? { displayField } : {}) },
});
const money = (key: string, en: string, bn: string, extra: Extra = {}) =>
  f(key, 'money', t(en, bn), { validation: { min: 0 }, ...extra });
const qty = (key: string, en: string, bn: string, extra: Extra = {}) =>
  f(key, 'decimal', t(en, bn), { validation: { min: 0 }, ...extra });
const count = (key: string, en: string, bn: string) =>
  f(key, 'int', t(en, bn), { readOnly: true, default: 0 });

export const LAND_STATUS_OPTIONS = opts(
  ['acquiring', 'Acquiring', 'অধিগ্রহণাধীন'],
  ['selling', 'Selling units', 'ইউনিট বিক্রয় চলছে'],
  ['sold_out', 'Sold out', 'সব বিক্রি'],
  ['in_project', 'In a project', 'প্রকল্পে'],
  ['closed', 'Closed', 'বন্ধ'],
);
export const GROUP_STATUS_OPTIONS = opts(
  ['forming', 'Forming', 'গঠনাধীন'],
  ['assigned', 'Members assigned', 'সদস্য যুক্ত'],
  ['decision_pending', 'Decision pending', 'সিদ্ধান্ত অপেক্ষমাণ'],
  ['stayed', 'Stayed', 'থেকে গেছে'],
  ['exited', 'Exited', 'বেরিয়ে গেছে'],
  ['in_project', 'In a project', 'প্রকল্পে'],
);
export const MEMBER_STATUS_OPTIONS = opts(
  ['registered', 'Registered', 'নিবন্ধিত'],
  ['active', 'Active', 'সক্রিয়'],
  ['defaulter', 'Defaulter', 'খেলাপি'],
  ['replaced', 'Replaced', 'প্রতিস্থাপিত'],
  ['exited', 'Exited', 'বেরিয়ে গেছে'],
);

export const land = {
  key: 'group_housing.land',
  module: 'group_housing',
  table: 'gh_lands',
  label: t('Group land', 'গ্রুপের জমি'),
  labelPlural: t('Group lands', 'গ্রুপের জমি'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['doc_no', 'name', 'name_bn', 'mouza', 'district'],
  permissionsKey: 'gh.land',
  numberSeries: 'gh.land',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.land],
  children: [{ key: 'owners', entity: 'group_housing.land_owner', parentField: 'land_id' }],
  fields: [
    f('doc_no', 'text', t('Land code', 'জমির কোড'), {
      readOnly: true,
      help: t('Given when the land is saved.', 'সংরক্ষণের সময় দেওয়া হয়।'),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 160 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 160 } }),
    f('acquisition_type', 'select', t('Acquired by', 'অধিগ্রহণের ধরন'), {
      required: true,
      default: 'purchase',
      options: opts(
        ['purchase', 'Purchase (all units the company’s)', 'ক্রয় (সব ইউনিট কোম্পানির)'],
        [
          'deal',
          'Deal with the landowner (share of units)',
          'জমির মালিকের সাথে চুক্তি (ইউনিটের ভাগ)',
        ],
      ),
    }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'acquiring',
      options: LAND_STATUS_OPTIONS,
    }),
    f('division', 'text', t('Division', 'বিভাগ'), { validation: { maxLength: 60 } }),
    f('district', 'text', t('District', 'জেলা'), { validation: { maxLength: 60 } }),
    f('upazila', 'text', t('Upazila / thana', 'উপজেলা / থানা'), { validation: { maxLength: 60 } }),
    f('mouza', 'text', t('Mouza', 'মৌজা'), { validation: { maxLength: 80 } }),
    f('address', 'textarea', t('Address', 'ঠিকানা'), { validation: { maxLength: 500 } }),
    qty('area_decimal', 'Area (decimal)', 'আয়তন (শতাংশ)'),
    qty('area_katha', 'Area (katha)', 'আয়তন (কাঠা)'),
    money('unit_price', 'Price per unit', 'ইউনিট প্রতি মূল্য', {
      help: t('Default price of one land unit on a sale.', 'বিক্রয়ে এক ইউনিটের ডিফল্ট মূল্য।'),
    }),
    count('total_units', 'Units', 'ইউনিট'),
    count('company_units', 'Company units', 'কোম্পানির ইউনিট'),
    count('owner_units', 'Landowner units', 'জমির মালিকের ইউনিট'),
    count('units_reserved', 'Reserved', 'সংরক্ষিত'),
    count('units_sold', 'Sold', 'বিক্রীত'),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      readOnly: true,
      help: t('Set when the land moves into a group project.', 'জমি গ্রুপ প্রকল্পে গেলে নির্ধারিত হয়।'),
      ...lookup('real_estate.project'),
    }),
    money('purchase_cost', 'Purchase cost', 'ক্রয়মূল্য'),
    money('registration_cost', 'Registration cost', 'রেজিস্ট্রেশন খরচ'),
    money('other_costs', 'Other costs', 'অন্যান্য খরচ'),
    f('registration_date', 'date', t('Registration date', 'রেজিস্ট্রেশনের তারিখ')),
    f('deed_no', 'text', t('Deed no.', 'দলিল নং'), { validation: { maxLength: 40 } }),
    f('owner_share_units', 'int', t('Landowner’s share (units)', 'জমির মালিকের ভাগ (ইউনিট)'), {
      validation: { min: 0 },
      hidden: { '!=': [{ var: 'acquisition_type' }, 'deal'] },
    }),
    f('company_share_units', 'int', t('Company’s share (units)', 'কোম্পানির ভাগ (ইউনিট)'), {
      validation: { min: 0 },
      hidden: { '!=': [{ var: 'acquisition_type' }, 'deal'] },
    }),
    f('share_ratio', 'text', t('Share ratio', 'ভাগের অনুপাত'), {
      validation: { maxLength: 40 },
      hidden: { '!=': [{ var: 'acquisition_type' }, 'deal'] },
    }),
    money('signing_money', 'Signing money', 'সাইনিং মানি', {
      hidden: { '!=': [{ var: 'acquisition_type' }, 'deal'] },
    }),
    money('monthly_rent', 'Rent until handover (monthly)', 'হস্তান্তর পর্যন্ত ভাড়া (মাসিক)', {
      hidden: { '!=': [{ var: 'acquisition_type' }, 'deal'] },
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
    f('owners', 'table', t('Land owners', 'জমির মালিক'), {
      table: { entity: 'group_housing.land_owner', parentField: 'land_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const landOwner = {
  key: 'group_housing.land_owner',
  module: 'group_housing',
  table: 'gh_land_owners',
  label: t('Land owner', 'জমির মালিক'),
  labelPlural: t('Land owners', 'জমির মালিক'),
  scope: 'company',
  kind: 'child',
  titleField: 'party_id',
  searchFields: [],
  permissionsKey: 'gh.land',
  fields: [
    f('land_id', 'lookup', t('Land', 'জমি'), { required: true, ...lookup('group_housing.land') }),
    f('party_id', 'lookup', t('Owner', 'মালিক'), {
      required: true,
      ...lookup('core_admin.party'),
    }),
    f('entitlement_units', 'int', t('Entitled units', 'প্রাপ্য ইউনিট'), {
      default: 0,
      validation: { min: 0 },
    }),
    f('entitlement_note', 'text', t('Entitlement note', 'প্রাপ্যতার নোট'), {
      validation: { maxLength: 300 },
    }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      readOnly: true,
      ...lookup('real_estate.project'),
    }),
  ],
} satisfies EntityDefinitionInput;

export const member = {
  key: 'group_housing.member',
  module: 'group_housing',
  table: 'gh_members',
  label: t('Member', 'সদস্য'),
  labelPlural: t('Members', 'সদস্য'),
  scope: 'company',
  kind: 'master',
  titleField: 'member_no',
  searchFields: ['member_no'],
  permissionsKey: 'gh.member',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.member],
  fields: [
    f('member_no', 'text', t('Member no.', 'সদস্য নং'), { readOnly: true }),
    f('party_id', 'lookup', t('Person', 'ব্যক্তি'), {
      readOnly: true,
      ...lookup('core_admin.party'),
    }),
    f('registered_on', 'date', t('Registered on', 'নিবন্ধনের তারিখ'), { readOnly: true }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'registered',
      options: MEMBER_STATUS_OPTIONS,
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
  ],
} satisfies EntityDefinitionInput;

export const group = {
  key: 'group_housing.group',
  module: 'group_housing',
  table: 'gh_groups',
  label: t('Group', 'গ্রুপ'),
  labelPlural: t('Groups', 'গ্রুপ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name'],
  permissionsKey: 'gh.group',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.group],
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[0-9A-Za-z_-]+$' },
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 160 } }),
    f('land_id', 'lookup', t('Land', 'জমি'), { required: true, ...lookup('group_housing.land') }),
    f('formed_on', 'date', t('Formed on', 'গঠনের তারিখ')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'forming',
      options: GROUP_STATUS_OPTIONS,
    }),
    count('members_count', 'Members', 'সদস্য'),
    count('units_count', 'Units', 'ইউনিট'),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      readOnly: true,
      ...lookup('real_estate.project'),
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
  ],
} satisfies EntityDefinitionInput;

export const groupDecision = {
  key: 'group_housing.group_decision',
  module: 'group_housing',
  table: 'gh_group_decisions',
  label: t('Group decision', 'গ্রুপের সিদ্ধান্ত'),
  labelPlural: t('Group decisions', 'গ্রুপের সিদ্ধান্ত'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'trigger',
  searchFields: ['trigger'],
  permissionsKey: 'gh.group_decision',
  workflow: 'group_decision',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.decision],
  fields: [
    f('group_id', 'lookup', t('Group', 'গ্রুপ'), {
      required: true,
      ...lookup('group_housing.group'),
    }),
    f('trigger', 'text', t('Why a decision', 'সিদ্ধান্তের কারণ'), {
      required: true,
      validation: { maxLength: 200 },
      help: t(
        'E.g. “Lake View land moves into the Lake View group project”.',
        'যেমন “লেক ভিউ জমি লেক ভিউ গ্রুপ প্রকল্পে যাচ্ছে”।',
      ),
    }),
    f('land_status', 'text', t('Land status at the time', 'তখন জমির অবস্থা'), {
      validation: { maxLength: 60 },
    }),
    f('project_id', 'lookup', t('Project (stay)', 'প্রকল্প (থাকলে)'), {
      ...lookup('real_estate.project'),
      help: t('The roster the members join when they stay.', 'থাকলে সদস্যরা যে তালিকায় যুক্ত হবেন।'),
    }),
    f('decision', 'select', t('Decision', 'সিদ্ধান্ত'), {
      required: true,
      options: opts(
        ['stay', 'Stay — join the project', 'থাকবে — প্রকল্পে যোগ দেবে'],
        ['exit', 'Exit — leave with settlement', 'বেরিয়ে যাবে — নিষ্পত্তিসহ'],
      ),
    }),
    f('decided_on', 'date', t('Decided on', 'সিদ্ধান্তের তারিখ'), { required: true }),
    f('resolution_file_id', 'file', t('Resolution', 'রেজুলেশন')),
    f('votes_for', 'int', t('Votes for', 'পক্ষে ভোট'), { validation: { min: 0 } }),
    f('votes_against', 'int', t('Votes against', 'বিপক্ষে ভোট'), { validation: { min: 0 } }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'draft',
      options: opts(
        ['draft', 'Draft', 'খসড়া'],
        ['recorded', 'Recorded', 'লিপিবদ্ধ'],
        ['approved', 'Approved', 'অনুমোদিত'],
      ),
    }),
    f('members_copied', 'int', t('Members copied to the roster', 'তালিকায় যুক্ত সদস্য'), {
      readOnly: true,
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
  ],
} satisfies EntityDefinitionInput;

export const roster = {
  key: 'group_housing.roster',
  module: 'group_housing',
  table: 'gh_roster',
  label: t('Roster entry', 'তালিকাভুক্তি'),
  labelPlural: t('Project roster', 'প্রকল্পের সদস্য তালিকা'),
  scope: 'company',
  kind: 'master',
  titleField: 'display_name',
  searchFields: ['display_name'],
  permissionsKey: 'gh.roster',
  scopeFields: { project: 'project_id' },
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      readOnly: true,
      ...lookup('real_estate.project'),
    }),
    f('member_id', 'lookup', t('Member', 'সদস্য'), {
      readOnly: true,
      ...lookup('group_housing.member'),
    }),
    f('display_name', 'text', t('Member', 'সদস্য'), { readOnly: true }),
    f('source_group_id', 'lookup', t('From Group', 'যে গ্রুপ থেকে'), {
      readOnly: true,
      ...lookup('group_housing.group'),
    }),
    f('units_count', 'int', t('Units', 'ইউনিট'), { readOnly: true }),
    f('entitlement', 'text', t('Entitlement', 'প্রাপ্যতা'), {
      validation: { maxLength: 120 },
      help: t(
        'The apartment type the member is entitled to, as in the project’s requirements (e.g. 3B).',
        'সদস্য যে ফ্ল্যাটের ধরন পাবেন, প্রকল্পের চাহিদা অনুযায়ী (যেমন 3B)।',
      ),
    }),
    f('joined_on', 'date', t('Joined on', 'যোগদানের তারিখ'), { readOnly: true }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'active',
      options: opts(
        ['active', 'Active', 'সক্রিয়'],
        ['defaulter', 'Defaulter', 'খেলাপি'],
        ['replaced', 'Replaced', 'প্রতিস্থাপিত'],
        ['exited', 'Exited', 'বেরিয়ে গেছে'],
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [land, landOwner, member, group, groupDecision, roster];

const section = (
  key: string,
  items: (string | { field: string; colSpan?: number } | { component: string; colSpan?: number })[],
  columns: 1 | 2 | 3 | 4 = 2,
) => ({
  key,
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});
const form = (
  key: string,
  entity: string,
  label: { en: string; bn: string },
  sections: ReturnType<typeof section>[],
): FormDefinitionInput => ({
  key,
  entity,
  label,
  mode: ['create', 'edit', 'view'],
  layout: { tabs: [{ key: 'main', label, sections }] },
});
export const forms: FormDefinitionInput[] = [
  form('gh_land.default', 'group_housing.land', t('Group land', 'গ্রুপের জমি'), [
    section('main', [
      'doc_no',
      'status',
      { field: 'name', colSpan: 2 },
      'name_bn',
      'acquisition_type',
      'unit_price',
      'project_id',
    ]),
    section('place', [
      'division',
      'district',
      'upazila',
      'mouza',
      { field: 'address', colSpan: 2 },
      'area_decimal',
      'area_katha',
    ]),
    section('acquisition', [
      'purchase_cost',
      'registration_cost',
      'other_costs',
      'registration_date',
      'deed_no',
      'owner_share_units',
      'company_share_units',
      'share_ratio',
      'signing_money',
      'monthly_rent',
    ]),
    section('units', [{ component: 'gh.LandUnits', colSpan: 1 }], 1),
    section('owners', [{ field: 'owners', colSpan: 1 }], 1),
    section('notes', [{ field: 'notes', colSpan: 1 }], 1),
  ]),
  form('gh_member.default', 'group_housing.member', t('Member', 'সদস্য'), [
    section('main', [
      'member_no',
      'status',
      'party_id',
      'registered_on',
      { field: 'notes', colSpan: 2 },
    ]),
    section('portal', [{ component: 'gh.PortalAccess', colSpan: 1 }], 1),
  ]),
  form('gh_group.default', 'group_housing.group', t('Group', 'গ্রুপ'), [
    section('main', [
      'code',
      'name',
      'land_id',
      'formed_on',
      'status',
      'project_id',
      { field: 'notes', colSpan: 2 },
    ]),
    section('members', [{ component: 'gh.GroupBuilder', colSpan: 1 }], 1),
  ]),
  form(
    'gh_group_decision.default',
    'group_housing.group_decision',
    t('Group decision', 'গ্রুপের সিদ্ধান্ত'),
    [
      section('main', [
        'group_id',
        'decision',
        { field: 'trigger', colSpan: 2 },
        'land_status',
        'project_id',
        'decided_on',
        'resolution_file_id',
        'votes_for',
        'votes_against',
        'status',
        'members_copied',
        { field: 'notes', colSpan: 2 },
      ]),
    ],
  ),
  form('gh_roster.default', 'group_housing.roster', t('Roster entry', 'তালিকাভুক্তি'), [
    section('main', [
      'project_id',
      'member_id',
      'source_group_id',
      'units_count',
      'entitlement',
      'joined_on',
      'status',
    ]),
  ]),
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'gh_land.list',
    entity: 'group_housing.land',
    label: t('Land register', 'জমির রেজিস্টার'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 110 },
      { field: 'name' },
      { field: 'acquisition_type' },
      { field: 'district' },
      { field: 'company_units', width: 90 },
      { field: 'units_sold', width: 90 },
      { field: 'owner_units', width: 90 },
      { field: 'status' },
    ],
    quickFilters: ['acquisition_type', 'status'],
    sort: [{ field: 'doc_no', dir: 'asc' }],
  },
  {
    key: 'gh_member.list',
    entity: 'group_housing.member',
    label: t('Members', 'সদস্য'),
    type: 'table',
    columns: [
      { field: 'member_no', width: 120 },
      { field: 'party_id' },
      { field: 'registered_on' },
      { field: 'status' },
    ],
    quickFilters: ['status'],
    sort: [{ field: 'member_no', dir: 'desc' }],
  },
  {
    key: 'gh_group.list',
    entity: 'group_housing.group',
    label: t('Groups', 'গ্রুপ'),
    type: 'table',
    columns: [
      { field: 'code', width: 100 },
      { field: 'name' },
      { field: 'land_id' },
      { field: 'members_count', width: 90 },
      { field: 'units_count', width: 90 },
      { field: 'status' },
    ],
    quickFilters: ['land_id', 'status'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'gh_group_decision.list',
    entity: 'group_housing.group_decision',
    label: t('Group decisions', 'গ্রুপের সিদ্ধান্ত'),
    type: 'table',
    columns: [
      { field: 'group_id' },
      { field: 'decision' },
      { field: 'decided_on' },
      { field: 'project_id' },
      { field: 'status' },
    ],
    quickFilters: ['decision', 'status'],
    sort: [{ field: 'decided_on', dir: 'desc' }],
  },
  {
    key: 'gh_roster.list',
    entity: 'group_housing.roster',
    label: t('Project roster', 'প্রকল্পের সদস্য তালিকা'),
    type: 'table',
    columns: [
      { field: 'project_id' },
      { field: 'member_id' },
      { field: 'source_group_id' },
      { field: 'units_count', width: 90 },
      { field: 'joined_on' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'joined_on', dir: 'asc' }],
  },
];

export const decisionWorkflow: WorkflowDefinitionInput = {
  key: 'group_decision',
  entity: 'group_housing.group_decision',
  stateField: 'status',
  initial: 'draft',
  states: [
    { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
    { key: 'recorded', label: t('Recorded', 'লিপিবদ্ধ'), color: 'warning', editable: false },
    { key: 'approved', label: t('Approved', 'অনুমোদিত'), color: 'success', editable: false },
  ],
  transitions: [
    {
      key: 'record',
      from: ['draft'],
      to: 'recorded',
      label: t('Record the decision', 'সিদ্ধান্ত লিপিবদ্ধ করুন'),
      serviceHook: HOOK_KEYS.decisionRecord,
    },
    {
      key: 'approve',
      from: ['recorded'],
      to: 'approved',
      label: t('Approve', 'অনুমোদন করুন'),
      serviceHook: HOOK_KEYS.decisionApprove,
    },
  ],
};
