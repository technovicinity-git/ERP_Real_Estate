// Group housing metadata of P5b-10 / P5b-11 (08-MODULES/group-housing.md §9, §10): read-only
// registers of settlements and apartment allocations (made on the replacement and lottery
// screens) and their prints — the settlement statement and the allotment letter (EN/BN).
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  PrintTemplateInput,
  Translation,
  ViewDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const ro = (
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
const lookup = (entity: string) => ({ lookup: { entity } });
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));

export const settlement = {
  key: 'group_housing.settlement',
  module: 'group_housing',
  table: 'gh_settlements',
  label: t('Settlement', 'নিষ্পত্তি'),
  labelPlural: t('Settlements', 'নিষ্পত্তি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'member_id',
  searchFields: [],
  permissionsKey: 'gh.settlement',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.settlement],
  fields: [
    ro('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    ro('kind', 'select', t('Kind', 'ধরন'), {
      options: opts(
        ['replacement', 'Replacement', 'প্রতিস্থাপন'],
        ['exit', 'Exit', 'প্রস্থান'],
        ['closure', 'Closure', 'সমাপ্তি'],
      ),
    }),
    ro('member_id', 'lookup', t('Outgoing member', 'বিদায়ী সদস্য'), lookup('group_housing.member')),
    ro('party_id', 'lookup', t('Party', 'পক্ষ'), lookup('core_admin.party')),
    ro(
      'incoming_member_id',
      'lookup',
      t('Incoming member', 'নতুন সদস্য'),
      lookup('group_housing.member'),
    ),
    ro('roster_id', 'lookup', t('Roster entry', 'তালিকার সদস্য'), lookup('group_housing.roster')),
    ro('units', 'int', t('Units', 'ইউনিট')),
    ro('paid_in', 'money', t('Paid in to the joint account', 'যৌথ হিসাবে জমা')),
    ro('forfeiture', 'money', t('Forfeiture', 'বাজেয়াপ্ত')),
    ro('admin_fee', 'money', t('Admin fee', 'প্রশাসনিক ফি')),
    ro('refund_owed', 'money', t('Refund owed', 'ফেরতযোগ্য')),
    ro(
      'direct_payment',
      'money',
      t('Paid directly by the incoming member', 'নতুন সদস্যের সরাসরি পরিশোধ'),
    ),
    ro('dues_transferred', 'money', t('Dues transferred', 'স্থানান্তরিত বকেয়া')),
    ro('incoming_pays', 'money', t('Incoming member pays in', 'নতুন সদস্য জমা দেবেন')),
    ro('refund_paid', 'money', t('Refund paid', 'ফেরত পরিশোধিত')),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      options: opts(['open', 'Refund open', 'ফেরত বাকি'], ['settled', 'Settled', 'নিষ্পন্ন']),
    }),
    ro('settled_on', 'date', t('Settled on', 'নিষ্পত্তির তারিখ')),
  ],
} satisfies EntityDefinitionInput;

export const allocation = {
  key: 'group_housing.allocation',
  module: 'group_housing',
  table: 'gh_allocations',
  label: t('Apartment allocation', 'ফ্ল্যাট বরাদ্দ'),
  labelPlural: t('Apartment allocations', 'ফ্ল্যাট বরাদ্দ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'unit_code',
  searchFields: ['unit_code'],
  permissionsKey: 'gh.allocation',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.allocation],
  fields: [
    ro('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    ro('member_id', 'lookup', t('Member', 'সদস্য'), lookup('group_housing.member')),
    ro('roster_id', 'lookup', t('Roster entry', 'তালিকার সদস্য'), lookup('group_housing.roster')),
    ro('unit_code', 'text', t('Apartment', 'ফ্ল্যাট')),
    ro('floor', 'text', t('Floor', 'তলা')),
    ro('apt_type', 'text', t('Type', 'ধরন')),
    ro('size_sft', 'decimal', t('Size (sft)', 'আয়তন (বর্গফুট)')),
    ro('pool', 'text', t('Pool', 'পুল')),
    ro('ticket', 'int', t('Draw no.', 'লটারি নং')),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      options: opts(
        ['allotted', 'Allotted', 'বরাদ্দকৃত'],
        ['handed_over', 'Handed over', 'হস্তান্তরিত'],
        ['cancelled', 'Cancelled (re-draw)', 'বাতিল (পুনঃলটারি)'],
      ),
    }),
    ro('handed_over_on', 'date', t('Handed over on', 'হস্তান্তরের তারিখ')),
    ro('handover_exception', 'textarea', t('Handover exception', 'হস্তান্তরের ব্যতিক্রম')),
  ],
} satisfies EntityDefinitionInput;

export const allocEntities = [settlement, allocation];

const section = (key: string, fields: string[], columns: 1 | 2 | 3 | 4 = 2) => ({
  key,
  columns,
  items: fields.map((field) => ({ field })),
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
  mode: ['view'],
  layout: { tabs: [{ key: 'main', label, sections }] },
});
export const allocForms: FormDefinitionInput[] = [
  form('gh_settlement.default', 'group_housing.settlement', t('Settlement', 'নিষ্পত্তি'), [
    section('who', [
      'project_id',
      'kind',
      'member_id',
      'incoming_member_id',
      'units',
      'status',
      'settled_on',
    ]),
    section('money', [
      'paid_in',
      'forfeiture',
      'admin_fee',
      'refund_owed',
      'direct_payment',
      'dues_transferred',
      'incoming_pays',
      'refund_paid',
    ]),
  ]),
  form(
    'gh_allocation.default',
    'group_housing.allocation',
    t('Apartment allocation', 'ফ্ল্যাট বরাদ্দ'),
    [
      section('main', [
        'project_id',
        'member_id',
        'unit_code',
        'floor',
        'apt_type',
        'size_sft',
        'pool',
        'ticket',
      ]),
      section('handover', ['status', 'handed_over_on', 'handover_exception']),
    ],
  ),
];

export const allocViews: ViewDefinitionInput[] = [
  {
    key: 'gh_settlement.list',
    entity: 'group_housing.settlement',
    label: t('Settlements', 'নিষ্পত্তি'),
    type: 'table',
    columns: [
      { field: 'member_id' },
      { field: 'incoming_member_id' },
      { field: 'units', width: 80 },
      { field: 'paid_in' },
      { field: 'refund_owed' },
      { field: 'refund_paid' },
      { field: 'status', width: 120 },
    ],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'gh_allocation.list',
    entity: 'group_housing.allocation',
    label: t('Allocation register', 'বরাদ্দ রেজিস্টার'),
    type: 'table',
    columns: [
      { field: 'unit_code', width: 120 },
      { field: 'floor', width: 100 },
      { field: 'apt_type', width: 90 },
      { field: 'member_id' },
      { field: 'status', width: 130 },
      { field: 'handed_over_on' },
    ],
    sort: [{ field: 'unit_code', dir: 'asc' }],
  },
];

const CSS = `
body { font-size: 10.5pt; }
header { display: flex; justify-content: space-between; border-bottom: 1px solid #333; padding-bottom: 2mm; margin-bottom: 6mm; }
.company { font-size: 14pt; font-weight: 700; }
.title { font-size: 14pt; font-weight: 700; text-align: right; }
.muted { color: #555; font-size: 9pt; }
table { width: 100%; border-collapse: collapse; margin: 4mm 0; }
th { text-align: left; font-weight: 600; width: 45%; padding: 1.5mm 0; vertical-align: top; }
td { padding: 1.5mm 0; }
td.amt { text-align: right; font-variant-numeric: tabular-nums; }
footer { display: flex; justify-content: space-between; margin-top: 22mm; }
footer span { border-top: 1px solid #333; min-width: 50mm; text-align: center; padding-top: 1mm; }
`;
const head = `
<header>
  <div><div class="company">{{company.name}}</div><div class="muted">{{company.address}}</div></div>
  <div class="title">{{t "title"}}</div>
</header>`;

export const settlementStatementTemplate: PrintTemplateInput = {
  key: 'gh_settlement_statement',
  entity: 'group_housing.settlement',
  label: t('Settlement statement', 'নিষ্পত্তি বিবরণী'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 14, right: 16, bottom: 14, left: 16 },
  pageNumbers: false,
  locale: 'user',
  html: `${head}
<table>
  <tr><th>{{t "project"}}</th><td>{{title "project_id" record.project_id}}</td></tr>
  <tr><th>{{t "outgoing"}}</th><td>{{title "member_id" record.member_id}}</td></tr>
  <tr><th>{{t "incoming"}}</th><td>{{title "incoming_member_id" record.incoming_member_id}}</td></tr>
  <tr><th>{{t "units"}}</th><td>{{record.units}}</td></tr>
</table>
<table>
  <tr><th>{{t "paid_in"}}</th><td class="amt">{{money record.paid_in}}</td></tr>
  <tr><th>− {{t "forfeiture"}}</th><td class="amt">{{money record.forfeiture}}</td></tr>
  <tr><th>− {{t "admin_fee"}}</th><td class="amt">{{money record.admin_fee}}</td></tr>
  <tr><th>{{t "refund_owed"}}</th><td class="amt"><strong>{{money record.refund_owed}}</strong></td></tr>
  <tr><th>{{t "words"}}</th><td>{{amountInWords record.refund_owed}}</td></tr>
  {{#if record.direct_payment}}<tr><th>{{t "direct"}}</th><td class="amt">{{money record.direct_payment}}</td></tr>{{/if}}
  <tr><th>{{t "dues"}}</th><td class="amt">{{money record.dues_transferred}}</td></tr>
  <tr><th>{{t "incoming_pays"}}</th><td class="amt">{{money record.incoming_pays}}</td></tr>
  <tr><th>{{t "refund_paid"}}</th><td class="amt">{{money record.refund_paid}}</td></tr>
</table>
<p class="muted">{{t "note"}}</p>
<footer><span>{{t "outgoing_sign"}}</span><span>{{t "incoming_sign"}}</span><span>{{t "committee_sign"}}</span></footer>`,
  css: CSS,
};

export const allotmentLetterTemplate: PrintTemplateInput = {
  key: 'gh_allotment_letter',
  entity: 'group_housing.allocation',
  label: t('Allotment letter', 'বরাদ্দপত্র'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 16, right: 18, bottom: 16, left: 18 },
  pageNumbers: false,
  locale: 'user',
  html: `${head}
<p>{{t "to"}}: <strong>{{title "member_id" record.member_id}}</strong></p>
<p>{{t "body"}}</p>
<table>
  <tr><th>{{t "project"}}</th><td>{{title "project_id" record.project_id}}</td></tr>
  <tr><th>{{t "apartment"}}</th><td><strong>{{record.unit_code}}</strong></td></tr>
  <tr><th>{{t "floor"}}</th><td>{{record.floor}}</td></tr>
  <tr><th>{{t "type"}}</th><td>{{record.apt_type}}</td></tr>
  <tr><th>{{t "draw"}}</th><td>{{record.pool}} · {{record.ticket}}</td></tr>
</table>
<p class="muted">{{t "note"}}</p>
<footer><span>{{t "chairman"}}</span><span>{{t "company_sign"}}</span></footer>`,
  css: CSS,
};

const STATEMENT: Record<string, [string, string]> = {
  title: ['Settlement statement', 'নিষ্পত্তি বিবরণী'],
  project: ['Project', 'প্রকল্প'],
  outgoing: ['Outgoing member', 'বিদায়ী সদস্য'],
  incoming: ['Incoming member', 'নতুন সদস্য'],
  units: ['Units handed over', 'হস্তান্তরিত ইউনিট'],
  paid_in: ['Paid in to the joint account', 'যৌথ হিসাবে জমা'],
  forfeiture: ['Forfeiture', 'বাজেয়াপ্ত'],
  admin_fee: ['Admin fee', 'প্রশাসনিক ফি'],
  refund_owed: ['Refund owed', 'ফেরতযোগ্য'],
  words: ['In words', 'কথায়'],
  direct: ['Paid directly by the incoming member', 'নতুন সদস্যের সরাসরি পরিশোধ'],
  dues: ['Dues transferred to the incoming member', 'নতুন সদস্যের কাছে স্থানান্তরিত বকেয়া'],
  incoming_pays: ['The incoming member pays in', 'নতুন সদস্য জমা দেবেন'],
  refund_paid: ['Refund paid so far', 'এ পর্যন্ত ফেরত পরিশোধিত'],
  note: [
    'Future installments of the units moved to the incoming member; months already paid stay with the outgoing member.',
    'ইউনিটগুলোর ভবিষ্যৎ কিস্তি নতুন সদস্যের কাছে গেছে; পরিশোধিত মাসগুলো বিদায়ী সদস্যের কাছেই থাকে।',
  ],
  outgoing_sign: ['Outgoing member', 'বিদায়ী সদস্য'],
  incoming_sign: ['Incoming member', 'নতুন সদস্য'],
  committee_sign: ['For the committee', 'কমিটির পক্ষে'],
};
const LETTER: Record<string, [string, string]> = {
  title: ['Allotment letter', 'বরাদ্দপত্র'],
  to: ['To', 'প্রতি'],
  body: [
    'In the lottery held in front of the committee, the apartment below was allotted to you.',
    'কমিটির উপস্থিতিতে অনুষ্ঠিত লটারিতে নিচের ফ্ল্যাটটি আপনার নামে বরাদ্দ হয়েছে।',
  ],
  project: ['Project', 'প্রকল্প'],
  apartment: ['Apartment', 'ফ্ল্যাট'],
  floor: ['Floor', 'তলা'],
  type: ['Type', 'ধরন'],
  draw: ['Lottery pool and number', 'লটারির পুল ও নম্বর'],
  note: [
    'Handover follows once your dues are cleared. Anyone can verify the draw from its published seed.',
    'বকেয়া পরিশোধের পর হস্তান্তর হবে। প্রকাশিত সিড থেকে যে কেউ লটারি যাচাই করতে পারেন।',
  ],
  chairman: ['Committee chairman', 'কমিটির সভাপতি'],
  company_sign: ['For the company', 'কোম্পানির পক্ষে'],
};
const tr = (template: string, table: Record<string, [string, string]>): Translation[] =>
  Object.entries(table).flatMap(([key, [en, bn]]) => [
    { locale: 'en' as const, key: `${template}.${key}`, text: en },
    { locale: 'bn' as const, key: `${template}.${key}`, text: bn },
  ]);
export const allocTranslations: Translation[] = [
  ...tr('gh_settlement_statement', STATEMENT),
  ...tr('gh_allotment_letter', LETTER),
];
