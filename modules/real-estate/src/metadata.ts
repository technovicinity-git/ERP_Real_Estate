// Real-estate base metadata (08-MODULES/real-estate.md §2–§3.1; P5-01..P5-03, P5-06): entities over
// the module's tables, their forms and list views, and the hold settings. The client's consultant
// may relabel, extend and re-arrange all of it in Studio; the status machine and prices stay in
// the module's services (a unit's status, ownership and landowner link are read-only here).
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';
import { HOLD_HOURS_SETTING, HOLD_MAX_HOURS_SETTING } from './service.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
/** A base column field. */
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

export const UNIT_STATUS_OPTIONS = [
  { value: 'available', label: t('Available', 'খালি'), color: 'available' },
  { value: 'held', label: t('Held', 'হোল্ডে'), color: 'held' },
  { value: 'booked', label: t('Booked', 'বুকড'), color: 'booked' },
  { value: 'sold', label: t('Sold', 'বিক্রীত'), color: 'sold' },
  { value: 'registered', label: t('Registered', 'রেজিস্ট্রিকৃত'), color: 'registered' },
  { value: 'handed_over', label: t('Handed over', 'হস্তান্তরিত'), color: 'handed-over' },
  { value: 'blocked', label: t('Blocked', 'ব্লকড'), color: 'blocked' },
  { value: 'not_for_sale', label: t('Not for sale', 'বিক্রয়ের জন্য নয়'), color: 'not-for-sale' },
];
const UNIT_TYPE_OPTIONS = opts(
  ['flat', 'Flat', 'ফ্ল্যাট'],
  ['duplex', 'Duplex', 'ডুপ্লেক্স'],
  ['penthouse', 'Penthouse', 'পেন্টহাউস'],
  ['plot', 'Plot', 'প্লট'],
  ['shop', 'Shop', 'দোকান'],
  ['office', 'Office', 'অফিস'],
  ['parking', 'Parking', 'পার্কিং'],
  ['storage', 'Storage', 'স্টোরেজ'],
);
const FACING_OPTIONS = opts(
  ['north', 'North', 'উত্তর'],
  ['south', 'South', 'দক্ষিণ'],
  ['east', 'East', 'পূর্ব'],
  ['west', 'West', 'পশ্চিম'],
  ['north_east', 'North-east', 'উত্তর-পূর্ব'],
  ['north_west', 'North-west', 'উত্তর-পশ্চিম'],
  ['south_east', 'South-east', 'দক্ষিণ-পূর্ব'],
  ['south_west', 'South-west', 'দক্ষিণ-পশ্চিম'],
);
const money = (key: string, en: string, bn: string, extra: Extra = {}) =>
  f(key, 'money', t(en, bn), { default: '0.00', validation: { min: 0 }, ...extra });
const area = (key: string, en: string, bn: string, extra: Extra = {}) =>
  f(key, 'decimal', t(en, bn), { precision: 4, validation: { min: 0 }, ...extra });

// ---------------------------------------------------------------- project, building, floor

export const project = {
  key: 'real_estate.project',
  module: 'real_estate',
  table: 're_projects',
  label: t('Project', 'প্রকল্প'),
  labelPlural: t('Projects', 'প্রকল্প'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn', 'mouza'],
  permissionsKey: 're.project',
  scopeFields: { project: 'id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.project],
  children: [
    { key: 'milestones', entity: 'real_estate.project_milestone', parentField: 'project_id' },
  ],
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[0-9A-Za-z_-]+$' },
      help: t(
        'Short code, also the project’s cost centre (e.g. LVR).',
        'ছোট কোড, প্রকল্পের খরচ কেন্দ্রও (যেমন LVR)।',
      ),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 160 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 160 } }),
    f('project_type', 'select', t('Type', 'ধরন'), {
      required: true,
      default: 'apartment',
      options: opts(
        ['apartment', 'Apartment', 'অ্যাপার্টমেন্ট'],
        ['plot', 'Plot', 'প্লট'],
        ['commercial', 'Commercial', 'বাণিজ্যিক'],
        ['mixed', 'Mixed use', 'মিশ্র'],
      ),
    }),
    f('delivery_model', 'select', t('Delivery', 'বাস্তবায়ন'), {
      default: 'developer',
      options: opts(
        ['developer', 'Developer', 'ডেভেলপার'],
        ['group', 'Group housing', 'গ্রুপ হাউজিং'],
      ),
    }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      default: 'planning',
      options: opts(
        ['planning', 'Planning', 'পরিকল্পনা'],
        ['launched', 'Launched', 'চালু'],
        ['under_construction', 'Under construction', 'নির্মাণাধীন'],
        ['completed', 'Completed', 'সম্পন্ন'],
        ['handed_over', 'Handed over', 'হস্তান্তরিত'],
        ['closed', 'Closed', 'বন্ধ'],
      ),
    }),
    f('cost_center_id', 'lookup', t('Cost centre', 'খরচ কেন্দ্র'), {
      readOnly: true,
      help: t('Created with the project.', 'প্রকল্পের সাথে তৈরি হয়।'),
      ...lookup('core_admin.cost_center'),
    }),
    f('division', 'text', t('Division', 'বিভাগ'), { validation: { maxLength: 60 } }),
    f('district', 'text', t('District', 'জেলা'), { validation: { maxLength: 60 } }),
    f('upazila', 'text', t('Upazila / thana', 'উপজেলা / থানা'), { validation: { maxLength: 60 } }),
    f('mouza', 'text', t('Mouza', 'মৌজা'), { validation: { maxLength: 80 } }),
    f('address', 'textarea', t('Address', 'ঠিকানা'), { validation: { maxLength: 500 } }),
    area('land_area_katha', 'Land (katha)', 'জমি (কাঠা)'),
    area('land_area_decimal', 'Land (decimal)', 'জমি (শতাংশ)'),
    f('approval_no', 'text', t('Approval no. (RAJUK/CDA)', 'অনুমোদন নং (রাজউক/সিডিএ)'), {
      validation: { maxLength: 60 },
    }),
    f('approval_date', 'date', t('Approval date', 'অনুমোদনের তারিখ')),
    f('storeys', 'int', t('Storeys', 'তলা'), { validation: { min: 0, max: 200 } }),
    f('basements', 'int', t('Basements', 'বেসমেন্ট'), {
      default: 0,
      validation: { min: 0, max: 10 },
    }),
    f('total_units', 'int', t('Units', 'ইউনিট'), { readOnly: true, default: 0 }),
    f('launch_date', 'date', t('Launch date', 'চালুর তারিখ')),
    f('expected_handover_date', 'date', t('Expected handover', 'প্রত্যাশিত হস্তান্তর')),
    f('description', 'textarea', t('Description', 'বিবরণ'), { validation: { maxLength: 4000 } }),
    f('milestones', 'table', t('Milestones', 'মাইলফলক'), {
      help: t(
        'Construction milestones that milestone dues wait for.',
        'নির্মাণের মাইলফলক, যার জন্য মাইলফলক কিস্তি অপেক্ষা করে।',
      ),
      table: { entity: 'real_estate.project_milestone', parentField: 'project_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const building = {
  key: 'real_estate.building',
  module: 'real_estate',
  table: 're_buildings',
  label: t('Building', 'ভবন'),
  labelPlural: t('Buildings', 'ভবন'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name'],
  permissionsKey: 're.project',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.building],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project'),
    }),
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      validation: { maxLength: 10, pattern: '^[0-9A-Za-z-]+$' },
      help: t(
        'Used in unit codes and floor names (A, B, Tower-1).',
        'ইউনিট কোড ও তলার নামে ব্যবহৃত (A, B, Tower-1)।',
      ),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('floors_count', 'int', t('Floors above ground (incl. ground)', 'মাটির উপরে তলা (নিচতলাসহ)'), {
      required: true,
      default: 1,
      validation: { min: 1, max: 200 },
    }),
    f('basements', 'int', t('Basements', 'বেসমেন্ট'), {
      default: 0,
      validation: { min: 0, max: 10 },
    }),
    f('sort_order', 'int', t('Order', 'ক্রম'), { default: 0 }),
  ],
} satisfies EntityDefinitionInput;

export const floor = {
  key: 'real_estate.floor',
  module: 'real_estate',
  table: 're_floors',
  label: t('Floor', 'তলা'),
  labelPlural: t('Floors', 'তলা'),
  scope: 'company',
  kind: 'master',
  titleField: 'title',
  searchFields: ['title', 'label'],
  permissionsKey: 're.project',
  scopeFields: { project: 'project_id' },
  auditLevel: 'none',
  fields: [
    f('title', 'text', t('Floor', 'তলা'), { readOnly: true }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      readOnly: true,
      ...lookup('real_estate.project'),
    }),
    f('building_id', 'lookup', t('Building', 'ভবন'), {
      readOnly: true,
      ...lookup('real_estate.building'),
    }),
    f('level', 'int', t('Level', 'স্তর'), { readOnly: true }),
    f('label', 'text', t('Label', 'নাম'), { readOnly: true }),
  ],
} satisfies EntityDefinitionInput;

// ---------------------------------------------------------------- unit

export const unit = {
  key: 'real_estate.unit',
  module: 'real_estate',
  table: 're_units',
  label: t('Unit', 'ইউনিট'),
  labelPlural: t('Units', 'ইউনিট'),
  scope: 'company',
  kind: 'master',
  titleField: 'code',
  searchFields: ['code', 'view_note'],
  permissionsKey: 're.unit',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.unit],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project'),
    }),
    f('building_id', 'lookup', t('Building', 'ভবন'), lookup('real_estate.building')),
    f('floor_id', 'lookup', t('Floor', 'তলা'), {
      help: t(
        'Pick the floor as "building / floor", e.g. A / 5.',
        'তলা বাছুন "ভবন / তলা" হিসেবে, যেমন A / 5।',
      ),
      ...lookup('real_estate.floor'),
    }),
    f('code', 'text', t('Unit no.', 'ইউনিট নং'), {
      required: true,
      validation: { maxLength: 20, pattern: '^[0-9A-Za-z/_-]+$' },
    }),
    f('position', 'text', t('Column', 'কলাম'), {
      validation: { maxLength: 10 },
      help: t(
        'Column on the floor in the availability grid (A, B, C…).',
        'খালি ইউনিটের গ্রিডে তলার কলাম (A, B, C…)।',
      ),
    }),
    f('unit_type', 'select', t('Type', 'ধরন'), {
      required: true,
      default: 'flat',
      options: UNIT_TYPE_OPTIONS,
    }),
    area('size_sft', 'Size (sft)', 'আয়তন (বর্গফুট)'),
    area('size_katha', 'Size (katha)', 'আয়তন (কাঠা)'),
    f('bedrooms', 'int', t('Bedrooms', 'শয়নকক্ষ'), { validation: { min: 0, max: 20 } }),
    f('bathrooms', 'int', t('Bathrooms', 'বাথরুম'), { validation: { min: 0, max: 20 } }),
    f('balconies', 'int', t('Balconies', 'বারান্দা'), { validation: { min: 0, max: 20 } }),
    f('facing', 'select', t('Facing', 'মুখ'), { options: FACING_OPTIONS }),
    f('view_note', 'text', t('View', 'দৃশ্য'), { validation: { maxLength: 80 } }),
    f('corner', 'boolean', t('Corner', 'কোণার'), { default: false }),
    area('road_width_ft', 'Road width (ft)', 'রাস্তার প্রস্থ (ফুট)'),
    money('base_rate_per_sft', 'Rate per sft', 'প্রতি বর্গফুট দর', {
      help: t('Used when no price list rate matches.', 'মূল্য তালিকার কোনো দর না মিললে ব্যবহৃত।'),
    }),
    money('base_price', 'Base price', 'মূল দাম', {
      help: t(
        'Base + premiums, stored from the price in force.',
        'মূল + প্রিমিয়াম, চালু দাম থেকে সংরক্ষিত।',
      ),
    }),
    f('parking_included', 'boolean', t('Parking included', 'পার্কিং অন্তর্ভুক্ত'), { default: false }),
    money('parking_price', 'Parking price', 'পার্কিং মূল্য'),
    money('utility_charge', 'Utility charge', 'ইউটিলিটি চার্জ'),
    money('other_charges', 'Other charges', 'অন্যান্য চার্জ'),
    money('total_price', 'Total price', 'মোট দাম', { readOnly: true }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'available',
      options: UNIT_STATUS_OPTIONS,
      help: t('Changes through hold, booking or block.', 'হোল্ড, বুকিং বা ব্লকের মাধ্যমে বদলায়।'),
    }),
    f('ownership', 'select', t('Ownership', 'মালিকানা'), {
      readOnly: true,
      default: 'developer',
      options: opts(
        ['developer', 'Developer', 'ডেভেলপার'],
        ['landowner', 'Landowner share', 'জমির মালিকের অংশ'],
      ),
    }),
    // Off with the landowner feature (P9-10): its lookup target goes with it.
    f('landowner_agreement_id', 'lookup', t('Landowner agreement', 'জমির মালিকের চুক্তি'), {
      readOnly: true,
      fieldGroup: 'landowner',
      ...lookup('real_estate.landowner_agreement'),
    }),
    f('block_reason', 'text', t('Block reason', 'ব্লকের কারণ'), { readOnly: true }),
    f('description', 'textarea', t('Description', 'বিবরণ'), { validation: { maxLength: 2000 } }),
  ],
} satisfies EntityDefinitionInput;

// ---------------------------------------------------------------- land & landowners (P5-02)

export const landParcel = {
  key: 'real_estate.land_parcel',
  module: 'real_estate',
  table: 're_land_parcels',
  label: t('Land parcel', 'জমির দাগ'),
  labelPlural: t('Land parcels', 'জমির দাগ'),
  scope: 'company',
  kind: 'master',
  titleField: 'dag_no',
  searchFields: ['dag_no', 'mouza', 'deed_no', 'khatian_rs'],
  permissionsKey: 're.land',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('mouza', 'text', t('Mouza', 'মৌজা'), { required: true, validation: { maxLength: 80 } }),
    f('jl_no', 'text', t('JL no.', 'জেএল নং'), { validation: { maxLength: 20 } }),
    f('khatian_cs', 'text', t('CS khatian', 'সিএস খতিয়ান'), { validation: { maxLength: 30 } }),
    f('khatian_sa', 'text', t('SA khatian', 'এসএ খতিয়ান'), { validation: { maxLength: 30 } }),
    f('khatian_rs', 'text', t('RS khatian', 'আরএস খতিয়ান'), { validation: { maxLength: 30 } }),
    f('khatian_bs', 'text', t('BS khatian', 'বিএস খতিয়ান'), { validation: { maxLength: 30 } }),
    f('dag_no', 'text', t('Dag no.', 'দাগ নং'), { required: true, validation: { maxLength: 30 } }),
    area('area_decimal', 'Area (decimal)', 'আয়তন (শতাংশ)', { required: true }),
    f('deed_no', 'text', t('Deed no.', 'দলিল নং'), { validation: { maxLength: 40 } }),
    f('deed_date', 'date', t('Deed date', 'দলিলের তারিখ')),
    f('seller_party_id', 'lookup', t('Seller', 'বিক্রেতা'), lookup('core_admin.party')),
    money('purchase_price', 'Purchase price', 'ক্রয়মূল্য'),
    money('registration_cost', 'Registration cost', 'রেজিস্ট্রেশন খরচ'),
    f('mutation_status', 'select', t('Mutation', 'নামজারি'), {
      default: 'pending',
      options: opts(
        ['pending', 'Not applied', 'আবেদন হয়নি'],
        ['applied', 'Applied', 'আবেদন করা হয়েছে'],
        ['done', 'Done', 'সম্পন্ন'],
      ),
    }),
    f('mutation_no', 'text', t('Mutation no.', 'নামজারি নং'), { validation: { maxLength: 40 } }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      default: 'negotiating',
      options: opts(
        ['negotiating', 'Negotiating', 'আলোচনাধীন'],
        ['purchased', 'Purchased', 'ক্রয়কৃত'],
        ['mutated', 'Mutated', 'নামজারিকৃত'],
        ['disputed', 'Disputed', 'বিরোধপূর্ণ'],
      ),
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
  ],
} satisfies EntityDefinitionInput;

export const landownerParty = {
  key: 'real_estate.landowner_party',
  module: 'real_estate',
  table: 're_landowner_parties',
  label: t('Landowner', 'জমির মালিক'),
  labelPlural: t('Landowners', 'জমির মালিক'),
  scope: 'company',
  kind: 'child',
  titleField: 'party_id',
  permissionsKey: 're.landowner',
  fields: [
    f('agreement_id', 'lookup', t('Agreement', 'চুক্তি'), lookup('real_estate.landowner_agreement')),
    f('party_id', 'lookup', t('Landowner', 'জমির মালিক'), {
      required: true,
      ...lookup('core_admin.party'),
    }),
    f('share_percent', 'percent', t('Share %', 'অংশ %'), {
      required: true,
      precision: 2,
      validation: { min: 0, max: 100 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const landownerAllocation = {
  key: 'real_estate.landowner_allocation',
  module: 'real_estate',
  table: 're_landowner_allocations',
  label: t('Allocated unit', 'বরাদ্দকৃত ইউনিট'),
  labelPlural: t('Allocated units', 'বরাদ্দকৃত ইউনিট'),
  scope: 'company',
  kind: 'child',
  titleField: 'unit_id',
  permissionsKey: 're.landowner',
  fields: [
    f('agreement_id', 'lookup', t('Agreement', 'চুক্তি'), lookup('real_estate.landowner_agreement')),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), { required: true, ...lookup('real_estate.unit') }),
    f('party_id', 'lookup', t('For landowner', 'যে মালিকের জন্য'), lookup('core_admin.party')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 200 } }),
  ],
} satisfies EntityDefinitionInput;

export const landownerAgreement = {
  key: 'real_estate.landowner_agreement',
  module: 'real_estate',
  table: 're_landowner_agreements',
  label: t('Landowner agreement', 'জমির মালিকের চুক্তি'),
  labelPlural: t('Landowner agreements', 'জমির মালিকের চুক্তি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'agreement_no',
  searchFields: ['agreement_no', 'poa_no'],
  permissionsKey: 're.landowner',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.landownerAgreement],
  children: [
    { key: 'parties', entity: 'real_estate.landowner_party', parentField: 'agreement_id' },
    { key: 'allocations', entity: 'real_estate.landowner_allocation', parentField: 'agreement_id' },
  ],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project'),
    }),
    f('agreement_no', 'text', t('Agreement no.', 'চুক্তি নং'), {
      required: true,
      validation: { maxLength: 40 },
    }),
    f('agreement_date', 'date', t('Agreement date', 'চুক্তির তারিখ'), { required: true }),
    f('ratio_developer', 'percent', t('Developer share %', 'ডেভেলপারের অংশ %'), {
      required: true,
      precision: 2,
      default: '60',
      validation: { min: 0, max: 100 },
    }),
    f('ratio_landowner', 'percent', t('Landowner share %', 'জমির মালিকের অংশ %'), {
      required: true,
      precision: 2,
      default: '40',
      validation: { min: 0, max: 100 },
    }),
    money('signing_money', 'Signing money', 'সাইনিং মানি'),
    money('monthly_rent', 'Monthly rent to landowner', 'মালিককে মাসিক ভাড়া'),
    f('rent_until', 'date', t('Rent until', 'ভাড়া পর্যন্ত')),
    f('poa_no', 'text', t('Power of attorney no.', 'আমমোক্তারনামা নং'), {
      validation: { maxLength: 40 },
    }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: opts(
        ['draft', 'Draft', 'খসড়া'],
        ['signed', 'Signed', 'স্বাক্ষরিত'],
        ['terminated', 'Terminated', 'বাতিল'],
      ),
      help: t(
        'Terminating returns the allocated units to sale.',
        'বাতিল করলে বরাদ্দকৃত ইউনিট আবার বিক্রয়ে ফিরে আসে।',
      ),
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
    f('parties', 'table', t('Landowners', 'জমির মালিক'), {
      table: { entity: 'real_estate.landowner_party', parentField: 'agreement_id' },
    }),
    f('allocations', 'table', t('Units for the landowners', 'মালিকদের জন্য ইউনিট'), {
      help: t(
        'These units become the landowners’ share and are not for sale.',
        'এই ইউনিটগুলো মালিকদের অংশ হবে এবং বিক্রয়ের জন্য নয়।',
      ),
      table: { entity: 'real_estate.landowner_allocation', parentField: 'agreement_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ---------------------------------------------------------------- price lists (P5-03)

export const priceListRate = {
  key: 'real_estate.price_list_rate',
  module: 'real_estate',
  table: 're_price_list_rates',
  label: t('Rate', 'দর'),
  labelPlural: t('Rates', 'দর'),
  scope: 'company',
  kind: 'child',
  titleField: 'rate_per_sft',
  permissionsKey: 're.price_list',
  fields: [
    f('price_list_id', 'lookup', t('Price list', 'মূল্য তালিকা'), lookup('real_estate.price_list')),
    f('building_id', 'lookup', t('Building', 'ভবন'), lookup('real_estate.building')),
    f('floor_from', 'int', t('From floor', 'তলা থেকে'), { validation: { min: -10, max: 200 } }),
    f('floor_to', 'int', t('To floor', 'তলা পর্যন্ত'), { validation: { min: -10, max: 200 } }),
    f('unit_type', 'select', t('Type', 'ধরন'), { options: UNIT_TYPE_OPTIONS }),
    f('facing', 'select', t('Facing', 'মুখ'), { options: FACING_OPTIONS }),
    f('rate_per_sft', 'money', t('Rate per sft', 'প্রতি বর্গফুট দর'), {
      required: true,
      validation: { min: 0.01 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const priceRule = {
  key: 'real_estate.price_rule',
  module: 'real_estate',
  table: 're_price_rules',
  label: t('Premium rule', 'প্রিমিয়াম নিয়ম'),
  labelPlural: t('Premium rules', 'প্রিমিয়াম নিয়ম'),
  scope: 'company',
  kind: 'child',
  titleField: 'label',
  permissionsKey: 're.price_list',
  fields: [
    f('price_list_id', 'lookup', t('Price list', 'মূল্য তালিকা'), lookup('real_estate.price_list')),
    f('rule_type', 'select', t('Premium for', 'প্রিমিয়াম'), {
      required: true,
      default: 'floor',
      options: opts(
        ['floor', 'Floor', 'তলা'],
        ['corner', 'Corner unit', 'কোণার ইউনিট'],
        ['facing', 'Facing', 'মুখ'],
        ['view', 'View', 'দৃশ্য'],
        ['unit_type', 'Unit type', 'ইউনিটের ধরন'],
      ),
    }),
    f('label', 'text', t('Shown as', 'দেখাবে'), { required: true, validation: { maxLength: 80 } }),
    f('floor_from', 'int', t('From floor', 'তলা থেকে'), { validation: { min: -10, max: 200 } }),
    f('floor_to', 'int', t('To floor', 'তলা পর্যন্ত'), { validation: { min: -10, max: 200 } }),
    f('facing', 'select', t('Facing', 'মুখ'), { options: FACING_OPTIONS }),
    f('unit_type', 'select', t('Type', 'ধরন'), { options: UNIT_TYPE_OPTIONS }),
    f('view_note', 'text', t('View contains', 'দৃশ্যে আছে'), { validation: { maxLength: 80 } }),
    f('basis', 'select', t('Basis', 'ভিত্তি'), {
      required: true,
      default: 'per_sft',
      options: opts(
        ['per_sft', 'Per sft', 'প্রতি বর্গফুট'],
        ['percent', '% of base', 'মূল দামের %'],
        ['fixed', 'Fixed amount', 'নির্দিষ্ট পরিমাণ'],
      ),
    }),
    f('value', 'decimal', t('Value', 'মান'), {
      required: true,
      precision: 4,
      validation: { min: 0 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const priceList = {
  key: 'real_estate.price_list',
  module: 'real_estate',
  table: 're_price_lists',
  label: t('Price list', 'মূল্য তালিকা'),
  labelPlural: t('Price lists', 'মূল্য তালিকা'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['name'],
  permissionsKey: 're.price_list',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.priceList],
  children: [
    { key: 'rates', entity: 'real_estate.price_list_rate', parentField: 'price_list_id' },
    { key: 'rules', entity: 'real_estate.price_rule', parentField: 'price_list_id' },
  ],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project'),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('effective_from', 'date', t('Effective from', 'কার্যকর'), {
      required: true,
      help: t(
        'The latest active list on a date is the one in force.',
        'কোনো তারিখে সর্বশেষ সক্রিয় তালিকাটিই চালু।',
      ),
    }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 1000 } }),
    f('rates', 'table', t('Rates per sft', 'প্রতি বর্গফুট দর'), {
      help: t(
        'The most specific matching row wins (building, floors, type, facing).',
        'সবচেয়ে নির্দিষ্ট মিলে যাওয়া সারিটি প্রযোজ্য (ভবন, তলা, ধরন, মুখ)।',
      ),
      table: { entity: 'real_estate.price_list_rate', parentField: 'price_list_id' },
    }),
    f('rules', 'table', t('Premiums', 'প্রিমিয়াম'), {
      table: { entity: 'real_estate.price_rule', parentField: 'price_list_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ---------------------------------------------------------------- holds (P5-06)

export const hold = {
  key: 'real_estate.hold',
  module: 'real_estate',
  table: 're_holds',
  label: t('Unit hold', 'ইউনিট হোল্ড'),
  labelPlural: t('Unit holds', 'ইউনিট হোল্ড'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'customer_name',
  searchFields: ['customer_name', 'phone'],
  permissionsKey: 're.hold',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.hold],
  fields: [
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), { readOnly: true, ...lookup('real_estate.unit') }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      readOnly: true,
      ...lookup('real_estate.project'),
    }),
    f('customer_name', 'text', t('Customer', 'গ্রাহক'), { readOnly: true }),
    f('phone', 'phone', t('Phone', 'ফোন'), { readOnly: true }),
    f('party_id', 'lookup', t('Customer record', 'গ্রাহকের রেকর্ড'), {
      readOnly: true,
      ...lookup('core_admin.party'),
    }),
    f('held_at', 'datetime', t('Held at', 'হোল্ডের সময়'), { readOnly: true }),
    f('expires_at', 'datetime', t('Expires', 'মেয়াদ শেষ'), { readOnly: true }),
    money('hold_money', 'Hold money', 'হোল্ড মানি', { readOnly: true }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'active',
      options: [
        { value: 'active', label: t('Active', 'সক্রিয়'), color: 'warning' },
        { value: 'released', label: t('Released', 'ছেড়ে দেওয়া'), color: 'neutral' },
        { value: 'expired', label: t('Expired', 'মেয়াদোত্তীর্ণ'), color: 'neutral' },
        { value: 'converted', label: t('Booked', 'বুকড'), color: 'success' },
      ],
    }),
    f('release_reason', 'text', t('Release reason', 'ছাড়ার কারণ'), { readOnly: true }),
    f('note', 'textarea', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [
  project,
  building,
  floor,
  unit,
  landParcel,
  landownerAgreement,
  landownerParty,
  landownerAllocation,
  priceList,
  priceListRate,
  priceRule,
  hold,
];

// ---------------------------------------------------------------- forms

const section = (
  key: string,
  items: (string | { field: string; colSpan?: number })[],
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
  form('project.default', 'real_estate.project', t('Project', 'প্রকল্প'), [
    section('main', [
      'code',
      'name',
      'name_bn',
      'project_type',
      'status',
      'delivery_model',
      'cost_center_id',
      'total_units',
    ]),
    section('place', [
      'division',
      'district',
      'upazila',
      'mouza',
      { field: 'address', colSpan: 2 },
      'land_area_katha',
      'land_area_decimal',
    ]),
    section('approval', [
      'approval_no',
      'approval_date',
      'storeys',
      'basements',
      'launch_date',
      'expected_handover_date',
      { field: 'description', colSpan: 2 },
    ]),
    section('milestones', [{ field: 'milestones', colSpan: 2 }]),
  ]),
  form('building.default', 'real_estate.building', t('Building', 'ভবন'), [
    section('main', [
      { field: 'project_id', colSpan: 2 },
      'code',
      'name',
      'floors_count',
      'basements',
      'sort_order',
    ]),
  ]),
  form('unit.default', 'real_estate.unit', t('Unit', 'ইউনিট'), [
    section('place', ['project_id', 'building_id', 'floor_id', 'code', 'position', 'unit_type']),
    section(
      'size',
      [
        'size_sft',
        'size_katha',
        'bedrooms',
        'bathrooms',
        'balconies',
        'facing',
        'view_note',
        'corner',
        'road_width_ft',
      ],
      3,
    ),
    section('price', [
      'base_rate_per_sft',
      'base_price',
      'parking_included',
      'parking_price',
      'utility_charge',
      'other_charges',
      'total_price',
    ]),
    section('status', [
      'status',
      'ownership',
      'landowner_agreement_id',
      'block_reason',
      { field: 'description', colSpan: 2 },
    ]),
  ]),
  form('land_parcel.default', 'real_estate.land_parcel', t('Land parcel', 'জমির দাগ'), [
    section('record', [
      'project_id',
      'mouza',
      'jl_no',
      'dag_no',
      'khatian_cs',
      'khatian_sa',
      'khatian_rs',
      'khatian_bs',
      'area_decimal',
    ]),
    section('deed', [
      'deed_no',
      'deed_date',
      'seller_party_id',
      'purchase_price',
      'registration_cost',
      'status',
      'mutation_status',
      'mutation_no',
      { field: 'notes', colSpan: 2 },
    ]),
  ]),
  form(
    'landowner_agreement.default',
    'real_estate.landowner_agreement',
    t('Landowner agreement', 'জমির মালিকের চুক্তি'),
    [
      section('main', [
        'project_id',
        'agreement_no',
        'agreement_date',
        'status',
        'ratio_developer',
        'ratio_landowner',
        'signing_money',
        'monthly_rent',
        'rent_until',
        'poa_no',
        { field: 'notes', colSpan: 2 },
      ]),
      section('parties', [{ field: 'parties', colSpan: 2 }]),
      section('allocations', [{ field: 'allocations', colSpan: 2 }]),
    ],
  ),
  form('price_list.default', 'real_estate.price_list', t('Price list', 'মূল্য তালিকা'), [
    section('main', [
      'project_id',
      'name',
      'effective_from',
      'active',
      { field: 'notes', colSpan: 2 },
    ]),
    section('rates', [{ field: 'rates', colSpan: 2 }]),
    section('rules', [{ field: 'rules', colSpan: 2 }]),
  ]),
  form('hold.default', 'real_estate.hold', t('Unit hold', 'ইউনিট হোল্ড'), [
    section('main', [
      'unit_id',
      'project_id',
      'customer_name',
      'phone',
      'party_id',
      'held_at',
      'expires_at',
      'hold_money',
      'status',
      'release_reason',
      { field: 'note', colSpan: 2 },
    ]),
  ]),
];

// ---------------------------------------------------------------- views

export const views: ViewDefinitionInput[] = [
  {
    key: 'project.list',
    entity: 'real_estate.project',
    label: t('Projects', 'প্রকল্প'),
    type: 'table',
    columns: [
      { field: 'code', width: 100 },
      { field: 'name' },
      { field: 'project_type' },
      { field: 'district' },
      { field: 'total_units', width: 90 },
      { field: 'status' },
    ],
    quickFilters: ['project_type', 'status'],
    sort: [{ field: 'name', dir: 'asc' }],
  },
  {
    key: 'building.list',
    entity: 'real_estate.building',
    label: t('Buildings', 'ভবন'),
    type: 'table',
    columns: [
      { field: 'project_id' },
      { field: 'code', width: 90 },
      { field: 'name' },
      { field: 'floors_count' },
      { field: 'basements' },
    ],
    quickFilters: ['project_id'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'unit.list',
    entity: 'real_estate.unit',
    label: t('Units', 'ইউনিট'),
    type: 'table',
    columns: [
      { field: 'code', width: 100 },
      { field: 'project_id' },
      { field: 'building_id' },
      { field: 'floor_id' },
      { field: 'unit_type' },
      { field: 'size_sft' },
      { field: 'facing' },
      { field: 'total_price', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status', 'unit_type', 'facing'],
    sort: [{ field: 'code', dir: 'asc' }],
    pageSize: 100,
  },
  {
    key: 'land_parcel.list',
    entity: 'real_estate.land_parcel',
    label: t('Land parcels', 'জমির দাগ'),
    type: 'table',
    columns: [
      { field: 'mouza' },
      { field: 'dag_no', width: 100 },
      { field: 'khatian_rs' },
      { field: 'area_decimal', aggregate: 'sum' },
      { field: 'project_id' },
      { field: 'purchase_price', aggregate: 'sum' },
      { field: 'mutation_status' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status', 'mutation_status'],
    sort: [{ field: 'mouza', dir: 'asc' }],
  },
  {
    key: 'landowner_agreement.list',
    entity: 'real_estate.landowner_agreement',
    label: t('Landowner agreements', 'জমির মালিকের চুক্তি'),
    type: 'table',
    columns: [
      { field: 'agreement_no' },
      { field: 'project_id' },
      { field: 'agreement_date' },
      { field: 'ratio_developer' },
      { field: 'ratio_landowner' },
      { field: 'signing_money', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'agreement_date', dir: 'desc' }],
  },
  {
    key: 'price_list.list',
    entity: 'real_estate.price_list',
    label: t('Price lists', 'মূল্য তালিকা'),
    type: 'table',
    columns: [
      { field: 'project_id' },
      { field: 'name' },
      { field: 'effective_from' },
      { field: 'active' },
    ],
    quickFilters: ['project_id', 'active'],
    sort: [{ field: 'effective_from', dir: 'desc' }],
  },
  {
    key: 'hold.list',
    entity: 'real_estate.hold',
    label: t('Unit holds', 'ইউনিট হোল্ড'),
    type: 'table',
    columns: [
      { field: 'unit_id' },
      { field: 'customer_name' },
      { field: 'phone' },
      { field: 'expires_at' },
      { field: 'hold_money' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'held_at', dir: 'desc' }],
  },
];

// ---------------------------------------------------------------- settings

export const settings: SettingDefinition[] = [
  {
    key: HOLD_HOURS_SETTING,
    type: 'int',
    label: t('A hold lasts (hours)', 'হোল্ডের মেয়াদ (ঘণ্টা)'),
    help: t('Offered by default in the Hold dialog.', 'হোল্ড ডায়ালগে ডিফল্ট হিসেবে দেখায়।'),
    default: 48,
    min: 1,
    max: 720,
    vendorLocked: false,
    group: 'holds',
  },
  {
    key: HOLD_MAX_HOURS_SETTING,
    type: 'int',
    label: t('Longest hold (hours)', 'সর্বোচ্চ হোল্ড (ঘণ্টা)'),
    default: 168,
    min: 1,
    max: 720,
    vendorLocked: false,
    group: 'holds',
  },
];
