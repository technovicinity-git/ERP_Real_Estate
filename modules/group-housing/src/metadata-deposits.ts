// Member deposits into a project's joint account as a read-only register (made on the joint
// account screen, P5b-08) and their money receipt (EN/BN, office and member copies, amount in
// words; P5b-13). The receipt says the money is held in the project's joint account, not the
// company's.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  PrintTemplateInput,
  Translation,
  ViewDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';
import { PAYMENT_MODE_OPTIONS } from './metadata-projects.js';

const t = (en: string, bn: string) => ({ en, bn });
const ro = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>> = {},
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

export const deposit = {
  key: 'group_housing.deposit',
  module: 'group_housing',
  table: 'gh_member_deposits',
  label: t('Member deposit', 'সদস্যের জমা'),
  labelPlural: t('Member deposits', 'সদস্যের জমা'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'cheque_no', 'reference_no'],
  permissionsKey: 'gh.deposit',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.deposit],
  fields: [
    ro('doc_no', 'text', t('Receipt no.', 'রসিদ নং')),
    ro('deposit_date', 'date', t('Date', 'তারিখ')),
    ro('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    ro('member_id', 'lookup', t('Member', 'সদস্য'), lookup('group_housing.member')),
    ro('party_id', 'lookup', t('Received from', 'প্রদানকারী'), lookup('core_admin.party')),
    ro('roster_id', 'lookup', t('Roster entry', 'তালিকার সদস্য'), lookup('group_housing.roster')),
    ro('amount', 'money', t('Amount', 'পরিমাণ')),
    ro('unallocated', 'money', t('Advance (not yet due)', 'অগ্রিম (এখনো প্রদেয় নয়)')),
    ro('mode', 'select', t('Paid by', 'পরিশোধের মাধ্যম'), { options: PAYMENT_MODE_OPTIONS }),
    ro('cheque_no', 'text', t('Cheque no.', 'চেক নং')),
    ro('cheque_date', 'date', t('Cheque date', 'চেকের তারিখ')),
    ro('bank_name', 'text', t('Bank', 'ব্যাংক')),
    ro('reference_no', 'text', t('Reference', 'রেফারেন্স')),
    ro('remarks', 'textarea', t('Remarks', 'মন্তব্য')),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'received',
      options: [
        { value: 'received', label: t('Received', 'গৃহীত') },
        { value: 'cancelled', label: t('Cancelled', 'বাতিল') },
      ],
    }),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

export const depositForm: FormDefinitionInput = {
  key: 'gh_deposit.default',
  entity: 'group_housing.deposit',
  label: t('Member deposit', 'সদস্যের জমা'),
  mode: ['view'],
  layout: {
    tabs: [
      {
        key: 'main',
        label: t('Member deposit', 'সদস্যের জমা'),
        sections: [
          {
            key: 'deposit',
            label: t('Deposit', 'জমা'),
            columns: 2,
            items: [
              'doc_no',
              'deposit_date',
              'project_id',
              'member_id',
              'party_id',
              'amount',
              'unallocated',
              'status',
            ].map((field) => ({ field })),
          },
          {
            key: 'payment',
            label: t('Payment', 'পরিশোধ'),
            columns: 2,
            items: [
              'mode',
              'cheque_no',
              'cheque_date',
              'bank_name',
              'reference_no',
              'remarks',
              'cancelled_on',
              'cancel_reason',
            ].map((field) => ({ field })),
          },
        ],
      },
    ],
  },
};

export const depositView: ViewDefinitionInput = {
  key: 'gh_deposit.list',
  entity: 'group_housing.deposit',
  label: t('Member deposits', 'সদস্যের জমা'),
  type: 'table',
  columns: [
    { field: 'doc_no', width: 120 },
    { field: 'deposit_date' },
    { field: 'project_id' },
    { field: 'member_id' },
    { field: 'amount' },
    { field: 'mode' },
    { field: 'status', width: 110 },
  ],
  quickFilters: ['project_id', 'mode', 'status'],
  sort: [{ field: 'deposit_date', dir: 'desc' }],
};

const copy = (which: string) => `
<section class="copy">
  <header>
    <div>
      <div class="company">{{company.name}}</div>
      <div class="muted">{{t "held_for"}} {{title "project_id" record.project_id}}</div>
    </div>
    <div class="right">
      <div class="title">{{t "title"}}</div>
      <div class="muted">{{t "${which}"}}</div>
    </div>
  </header>
  <table class="facts">
    <tr><th>{{t "no"}}</th><td>{{record.doc_no}}</td><th>{{t "date"}}</th><td>{{date record.deposit_date}}</td></tr>
    <tr><th>{{t "from"}}</th><td colspan="3">{{title "party_id" record.party_id}} · {{title "member_id" record.member_id}}</td></tr>
    <tr><th>{{t "amount"}}</th><td colspan="3"><strong>{{money record.amount}}</strong></td></tr>
    <tr><th>{{t "words"}}</th><td colspan="3">{{amountInWords record.amount}}</td></tr>
    <tr><th>{{t "mode"}}</th><td colspan="3">{{#ifEq record.mode "cash"}}{{t "cash"}}{{/ifEq}}{{#ifEq record.mode "cheque"}}{{t "cheque"}}{{/ifEq}}{{#ifEq record.mode "pay_order"}}{{t "pay_order"}}{{/ifEq}}{{#ifEq record.mode "bank_transfer"}}{{t "bank_transfer"}}{{/ifEq}}{{#ifEq record.mode "mobile_banking"}}{{t "mobile_banking"}}{{/ifEq}}{{#if record.cheque_no}} · {{t "cheque_no"}} {{record.cheque_no}} ({{date record.cheque_date}}){{#if record.bank_name}}, {{record.bank_name}}{{/if}}{{/if}}{{#if record.reference_no}} · {{t "reference"}} {{record.reference_no}}{{/if}}</td></tr>
    <tr><th>{{t "for"}}</th><td colspan="3">{{t "for_text"}}{{#if record.unallocated}} · {{t "advance"}} {{money record.unallocated}}{{/if}}</td></tr>
  </table>
  {{#ifEq record.status "cancelled"}}<p class="void">{{t "cancelled"}}</p>{{/ifEq}}
  {{#if record.cheque_no}}<p class="muted">{{t "cheque_note"}}</p>{{/if}}
  <footer><span>{{t "received_by"}}: {{user.username}}</span><span>{{t "signature"}}</span></footer>
</section>`;

export const depositReceiptTemplate: PrintTemplateInput = {
  key: 'gh_deposit_receipt',
  entity: 'group_housing.deposit',
  label: t('Installment money receipt', 'কিস্তির মানি রিসিট'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 10, right: 12, bottom: 10, left: 12 },
  pageNumbers: false,
  locale: 'user',
  html: `${copy('office_copy')}<div class="cut"></div>${copy('member_copy')}`,
  css: `
.copy { height: 132mm; display: flex; flex-direction: column; gap: 3mm; font-size: 10pt; }
header { display: flex; justify-content: space-between; border-bottom: 1px solid #333; padding-bottom: 2mm; }
.company { font-size: 13pt; font-weight: 700; }
.title { font-size: 13pt; font-weight: 700; text-align: right; }
.right { text-align: right; }
.muted { color: #555; font-size: 8.5pt; }
.void { color: #b00020; font-weight: 700; font-size: 12pt; }
table { width: 100%; border-collapse: collapse; }
.facts th { text-align: left; font-weight: 600; width: 22%; padding: 1mm 0; vertical-align: top; }
.facts td { padding: 1mm 0; }
footer { margin-top: auto; display: flex; justify-content: space-between; padding-top: 8mm; }
footer span:last-child { border-top: 1px solid #333; min-width: 45mm; text-align: center; }
.cut { border-top: 1px dashed #999; margin: 4mm 0; }
`,
};

const RECEIPT: Record<string, [string, string]> = {
  title: ['Installment money receipt', 'কিস্তির মানি রিসিট'],
  held_for: ['Joint account of', 'যৌথ হিসাব:'],
  office_copy: ['Office copy', 'অফিস কপি'],
  member_copy: ['Member copy', 'সদস্য কপি'],
  no: ['Receipt no.', 'রসিদ নং'],
  date: ['Date', 'তারিখ'],
  from: ['Received from', 'গ্রহণ করা হলো'],
  amount: ['Amount', 'পরিমাণ'],
  words: ['In words', 'কথায়'],
  mode: ['Paid by', 'পরিশোধের মাধ্যম'],
  cash: ['Cash', 'নগদ'],
  cheque: ['Cheque', 'চেক'],
  pay_order: ['Pay order', 'পে-অর্ডার'],
  bank_transfer: ['Bank transfer', 'ব্যাংক ট্রান্সফার'],
  mobile_banking: ['Mobile banking', 'মোবাইল ব্যাংকিং'],
  cheque_no: ['Cheque no.', 'চেক নং'],
  reference: ['Ref.', 'রেফ.'],
  for: ['For', 'বাবদ'],
  for_text: [
    'Project installments, held in the joint account',
    'প্রকল্পের কিস্তি, যৌথ হিসাবে সংরক্ষিত',
  ],
  advance: ['of which advance', 'যার মধ্যে অগ্রিম'],
  cancelled: ['CANCELLED', 'বাতিল'],
  cheque_note: ['Subject to the cheque being cleared.', 'চেক নগদায়নের সাপেক্ষে।'],
  received_by: ['Received by', 'গ্রহণকারী'],
  signature: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

export const depositTranslations: Translation[] = Object.entries(RECEIPT).flatMap(
  ([key, [en, bn]]) => [
    { locale: 'en' as const, key: `gh_deposit_receipt.${key}`, text: en },
    { locale: 'bn' as const, key: `gh_deposit_receipt.${key}`, text: bn },
  ],
);
