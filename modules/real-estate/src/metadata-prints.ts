// Print templates of the sales cycle (P5-17; real-estate §3.2–3.10, 14 §11), EN and BN, beside
// the money receipt (P5-10). Handlebars over the record plus what `NoticeService.printData`
// computes (`booking`/`sale`, `customer`, `applicants`, `nominees`, `schedule`, `statement`).
// Each is printed with `print.<key>` by someone who can read the record; editable in Studio.
//   - allotment_letter (booking): the unit allotted, price and the payment schedule;
//   - sale_agreement (sale): parties, property, price, schedule, standard clauses, signatures;
//   - customer_statement (sale): a ledger of dues and receipts with a running balance, upcoming
//     dues, totals — "as of" today;
//   - handover_letter (handover): possession handed over, the checklist, signatures.
import type { PrintTemplateInput, Translation } from '@nexus/core-metadata';

import { HANDOVER_ENTITY } from './after-sale-service.js';
import { BOOKING_ENTITY } from './booking-service.js';
import { SALE_ENTITY } from './sale-service.js';

const t = (en: string, bn: string) => ({ en, bn });

const CSS = `
body { font-size: 10.5pt; }
header.doc { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.company { font-size: 14pt; font-weight: 700; }
.muted { color: #555; font-size: 9pt; }
h1 { font-size: 14pt; margin: 0 0 1mm; text-align: right; }
h2 { font-size: 11pt; margin: 5mm 0 2mm; border-bottom: 1px solid #bbb; padding-bottom: 1mm; }
table { width: 100%; border-collapse: collapse; }
.facts th { text-align: left; font-weight: 600; width: 26%; padding: 1mm 0; vertical-align: top; }
.facts td { padding: 1mm 0; }
.lines th { background: #f2f2f2; font-weight: 600; }
.lines th, .lines td { border: 1px solid #ccc; padding: 1.2mm 1.5mm; text-align: left; vertical-align: top; }
.lines tfoot td { font-weight: 700; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cards { display: flex; gap: 3mm; margin: 3mm 0; }
.cards div { flex: 1; border: 1px solid #ccc; padding: 2mm; }
.cards b { display: block; font-size: 12pt; }
.warn { border: 1px solid #b45309; color: #b45309; padding: 2mm; font-weight: 600; }
ol.clauses li { margin-bottom: 1.5mm; }
.signs { display: flex; justify-content: space-between; gap: 8mm; margin-top: 18mm; }
.signs div { flex: 1; border-top: 1px solid #333; padding-top: 1mm; text-align: center; font-size: 9pt; }
p { margin: 0 0 2mm; text-align: justify; }
`;

const header = `
<header class="doc">
  <div>
    <div class="company">{{company.name}}</div>
    <div class="muted">{{company.address}}</div>
    {{#if company.bin}}<div class="muted">BIN {{company.bin}}</div>{{/if}}
  </div>
  <div>
    <h1>{{t "title"}}</h1>
    <div class="muted" style="text-align:right">{{t "date"}}: {{date today}}</div>
  </div>
</header>`;

/** A due's own words (booking money, installment 3/36…). */
const dueText = (type: string, part: string, label: string) =>
  `{{#ifEq ${type} "booking_money"}}{{t "booking_money"}}{{/ifEq}}{{#ifEq ${type} "down_payment"}}{{t "down_payment"}}{{/ifEq}}{{#ifEq ${type} "installment"}}{{t "installment"}} {{number ${part}No}}/{{number ${part}Count}}{{/ifEq}}{{#ifEq ${type} "milestone"}}{{t "milestone"}}{{#if ${label}}} — {{${label}}}{{/if}}{{/ifEq}}{{#ifEq ${type} "charge"}}{{t "charge"}}{{#if ${label}}} — {{${label}}}{{/if}}{{/ifEq}}{{#ifEq ${type} "vat"}}{{t "vat"}}{{/ifEq}}`;

const scheduleTable = `
<table class="lines">
  <thead><tr><th>#</th><th>{{t "due"}}</th><th>{{t "due_date"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
  <tbody>
    {{#each schedule}}<tr><td>{{number seq}}</td><td>${dueText('dueType', 'part', 'label')}</td><td>{{#if dueDate}}{{date dueDate}}{{else}}{{t "on_milestone"}}{{/if}}</td><td class="num">{{money amount}}</td></tr>{{/each}}
  </tbody>
</table>`;

const applicantsTable = `
<table class="lines">
  <thead><tr><th>{{t "name"}}</th><th>{{t "role"}}</th><th>{{t "phone"}}</th><th>{{t "nid"}}</th></tr></thead>
  <tbody>
    {{#each applicants}}<tr><td>{{name}}</td><td>{{#ifEq role "primary"}}{{t "primary"}}{{else}}{{t "co_applicant"}}{{/ifEq}}</td><td>{{phone}}</td><td>{{nid}}</td></tr>{{/each}}
  </tbody>
</table>`;

const nomineesTable = `
{{#if nominees.length}}
<h2>{{t "nominees"}}</h2>
<table class="lines">
  <thead><tr><th>{{t "name"}}</th><th>{{t "relation"}}</th><th class="num">{{t "share"}}</th></tr></thead>
  <tbody>{{#each nominees}}<tr><td>{{name}}</td><td>{{relation}}</td><td class="num">{{sharePercent}}%</td></tr>{{/each}}</tbody>
</table>
{{/if}}`;

const base = {
  paper: 'A4' as const,
  orientation: 'portrait' as const,
  marginsMm: { top: 14, right: 14, bottom: 16, left: 14 },
  pageNumbers: true,
  locale: 'user' as const,
  css: CSS,
};

export const allotmentLetterTemplate: PrintTemplateInput = {
  ...base,
  key: 'allotment_letter',
  entity: BOOKING_ENTITY,
  label: t('Allotment letter', 'বরাদ্দপত্র'),
  html: `${header}
{{#ifEq booking.status "confirmed"}}{{else}}<p class="warn">{{t "not_confirmed"}}</p>{{/ifEq}}
<table class="facts">
  <tr><th>{{t "booking_no"}}</th><td>{{booking.docNo}} · {{date booking.bookingDate}}</td></tr>
  <tr><th>{{t "to"}}</th><td>{{customer.name}}{{#if customer.phone}} · {{customer.phone}}{{/if}}</td></tr>
</table>
<p>{{t "dear"}} {{customer.name}},</p>
<p>{{t "allot_1"}} <b>{{booking.unit.code}}</b>{{#if booking.unit.floorLabel}} ({{t "floor"}} {{booking.unit.floorLabel}}){{/if}}{{#if booking.unit.sizeSft}}, {{number booking.unit.sizeSft}} {{t "sft"}}{{/if}}, <b>{{booking.project.name}}</b>. {{t "allot_2"}} <b>{{money booking.amount}}</b> ({{amountInWords booking.amount}}){{#ifEq booking.discountAmount "0.00"}}{{else}}, {{t "after_discount"}} {{money booking.discountAmount}}{{/ifEq}}. {{t "allot_3"}}</p>
<h2>{{t "applicants"}}</h2>
${applicantsTable}
${nomineesTable}
<h2>{{t "schedule"}}</h2>
${scheduleTable}
<p class="muted" style="margin-top:3mm">{{t "allot_note"}}</p>
<div class="signs"><div>{{t "customer_sign"}}</div><div>{{t "authorised_sign"}}</div></div>`,
};

export const saleAgreementTemplate: PrintTemplateInput = {
  ...base,
  key: 'sale_agreement',
  entity: SALE_ENTITY,
  label: t('Agreement for sale', 'বিক্রয় চুক্তিপত্র'),
  html: `${header}
<table class="facts">
  <tr><th>{{t "agreement_no"}}</th><td>{{#if sale.agreementNo}}{{sale.agreementNo}}{{#if sale.agreementDate}} · {{date sale.agreementDate}}{{/if}}{{else}}{{sale.docNo}}{{/if}}</td></tr>
  <tr><th>{{t "sale_no"}}</th><td>{{sale.docNo}} · {{date sale.saleDate}}</td></tr>
</table>
<h2>{{t "parties"}}</h2>
<p><b>{{t "first_party"}}:</b> {{company.legalName}}{{#unless company.legalName}}{{company.name}}{{/unless}}, {{company.address}} — {{t "developer"}}.</p>
<p><b>{{t "second_party"}}:</b> {{t "purchasers"}}</p>
${applicantsTable}
${nomineesTable}
<h2>{{t "property"}}</h2>
<table class="facts">
  <tr><th>{{t "project"}}</th><td>{{sale.project.name}}</td></tr>
  <tr><th>{{t "unit"}}</th><td>{{sale.unit.code}}{{#if sale.unit.floorLabel}} · {{t "floor"}} {{sale.unit.floorLabel}}{{/if}}{{#if sale.unit.sizeSft}} · {{number sale.unit.sizeSft}} {{t "sft"}}{{/if}}</td></tr>
  <tr><th>{{t "price"}}</th><td><b>{{money sale.summary.total}}</b> ({{amountInWords sale.summary.total}})</td></tr>
</table>
<h2>{{t "schedule"}}</h2>
${scheduleTable}
<h2>{{t "terms"}}</h2>
<ol class="clauses">
  <li>{{t "clause_1"}}</li><li>{{t "clause_2"}}</li><li>{{t "clause_3"}}</li><li>{{t "clause_4"}}</li><li>{{t "clause_5"}}</li><li>{{t "clause_6"}}</li>
</ol>
<div class="signs"><div>{{t "first_party_sign"}}</div><div>{{t "second_party_sign"}}</div></div>
<div class="signs"><div>{{t "witness"}} 1</div><div>{{t "witness"}} 2</div></div>`,
};

export const customerStatementTemplate: PrintTemplateInput = {
  ...base,
  key: 'customer_statement',
  entity: SALE_ENTITY,
  label: t('Customer statement', 'গ্রাহক বিবরণী'),
  html: `${header}
<table class="facts">
  <tr><th>{{t "customer"}}</th><td>{{customer.name}}{{#if customer.phone}} · {{customer.phone}}{{/if}}</td></tr>
  <tr><th>{{t "unit"}}</th><td>{{sale.project.name}} · {{sale.unit.code}}</td></tr>
  <tr><th>{{t "sale_no"}}</th><td>{{sale.docNo}} · {{date sale.saleDate}}</td></tr>
  <tr><th>{{t "as_of"}}</th><td>{{date statement.asOf}}</td></tr>
</table>
<div class="cards">
  <div>{{t "total"}}<b>{{money sale.summary.total}}</b></div>
  <div>{{t "paid"}}<b>{{money sale.summary.paid}}</b></div>
  <div>{{t "outstanding"}}<b>{{money sale.summary.outstanding}}</b></div>
  <div>{{t "overdue"}}<b>{{money sale.summary.overdue}}</b></div>
</div>
<h2>{{t "ledger"}}</h2>
<table class="lines">
  <thead><tr><th>{{t "date"}}</th><th>{{t "particulars"}}</th><th class="num">{{t "debit"}}</th><th class="num">{{t "credit"}}</th><th class="num">{{t "balance"}}</th></tr></thead>
  <tbody>
    {{#each statement.lines}}<tr><td>{{date date}}</td><td>{{#ifEq kind "due"}}${dueText('type', 'part', 'label')}{{else}}{{t "receipt"}} {{ref}}{{#if pending}} ({{t "pending"}}){{/if}}{{/ifEq}}</td><td class="num">{{#ifEq debit "0.00"}}{{else}}{{money debit}}{{/ifEq}}</td><td class="num">{{#ifEq credit "0.00"}}{{else}}{{money credit}}{{/ifEq}}</td><td class="num">{{money balance}}</td></tr>{{/each}}
  </tbody>
  <tfoot><tr><td colspan="2">{{t "totals"}}</td><td class="num">{{money statement.totalDebit}}</td><td class="num">{{money statement.totalCredit}}</td><td class="num">{{money statement.balance}}</td></tr></tfoot>
</table>
{{#if statement.advance}}<p class="muted">{{t "advance_note"}}</p>{{/if}}
{{#if statement.upcoming.length}}
<h2>{{t "upcoming"}}</h2>
<table class="lines">
  <thead><tr><th>{{t "due"}}</th><th>{{t "due_date"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
  <tbody>{{#each statement.upcoming}}<tr><td>${dueText('dueType', 'part', 'label')}</td><td>{{#if dueDate}}{{date dueDate}}{{else}}{{t "on_milestone"}}{{/if}}</td><td class="num">{{money net}}</td></tr>{{/each}}</tbody>
</table>
{{/if}}
<p class="muted" style="margin-top:4mm">{{t "statement_note"}}</p>`,
};

export const handoverLetterTemplate: PrintTemplateInput = {
  ...base,
  key: 'handover_letter',
  entity: HANDOVER_ENTITY,
  label: t('Handover letter', 'হস্তান্তরপত্র'),
  html: `${header}
{{#ifEq record.status "done"}}{{else}}<p class="warn">{{t "not_done"}}</p>{{/ifEq}}
<table class="facts">
  <tr><th>{{t "to"}}</th><td>{{customer.name}}{{#if customer.phone}} · {{customer.phone}}{{/if}}</td></tr>
  <tr><th>{{t "sale_no"}}</th><td>{{sale.docNo}}</td></tr>
</table>
<p>{{t "dear"}} {{customer.name}},</p>
<p>{{t "handover_1"}} <b>{{sale.unit.code}}</b>{{#if sale.unit.floorLabel}} ({{t "floor"}} {{sale.unit.floorLabel}}){{/if}}, <b>{{sale.project.name}}</b>, {{t "handover_2"}} {{#if record.handover_date}}<b>{{date record.handover_date}}</b>{{else}}<b>{{date today}}</b>{{/if}}.</p>
<h2>{{t "checklist"}}</h2>
<table class="lines">
  <thead><tr><th>{{t "item"}}</th><th>{{t "done"}}</th><th>{{t "note"}}</th></tr></thead>
  <tbody>{{#each checklist}}<tr><td>{{#ifEq key "keys"}}{{t "item_keys"}}{{/ifEq}}{{#ifEq key "electricity"}}{{t "item_electricity"}}{{/ifEq}}{{#ifEq key "gas"}}{{t "item_gas"}}{{/ifEq}}{{#ifEq key "water"}}{{t "item_water"}}{{/ifEq}}{{#ifEq key "fittings"}}{{t "item_fittings"}}{{/ifEq}}{{#ifEq key "documents"}}{{t "item_documents"}}{{/ifEq}}</td><td>{{#if done}}✓{{else}}—{{/if}}</td><td>{{note}}</td></tr>{{/each}}</tbody>
</table>
{{#ifEq record.outstanding "0.00"}}<p>{{t "no_dues"}}</p>{{else}}<p class="warn">{{t "dues_open"}} {{money record.outstanding}}</p>{{/ifEq}}
<p>{{t "handover_3"}}</p>
<div class="signs"><div>{{t "customer_sign"}}</div><div>{{t "authorised_sign"}}</div></div>`,
};

export const salesPrintTemplates = [
  allotmentLetterTemplate,
  saleAgreementTemplate,
  customerStatementTemplate,
  handoverLetterTemplate,
];

// ---------------------------------------------------------------- texts (EN, BN)

const COMMON: Record<string, [string, string]> = {
  date: ['Date', 'তারিখ'],
  to: ['To', 'প্রতি'],
  dear: ['Dear', 'প্রিয়'],
  name: ['Name', 'নাম'],
  role: ['Role', 'ভূমিকা'],
  phone: ['Phone', 'ফোন'],
  nid: ['NID', 'জাতীয় পরিচয়পত্র'],
  primary: ['Primary applicant', 'প্রধান আবেদনকারী'],
  co_applicant: ['Co-applicant', 'সহ-আবেদনকারী'],
  nominees: ['Nominees', 'নমিনি'],
  relation: ['Relation', 'সম্পর্ক'],
  share: ['Share', 'অংশ'],
  applicants: ['Applicants', 'আবেদনকারী'],
  schedule: ['Payment schedule', 'পরিশোধের সূচি'],
  due: ['Installment', 'কিস্তি'],
  due_date: ['Due date', 'নির্ধারিত তারিখ'],
  amount: ['Amount', 'পরিমাণ'],
  on_milestone: ['On the milestone', 'মাইলফলক অর্জনে'],
  booking_money: ['Booking money', 'বুকিং মানি'],
  down_payment: ['Down payment', 'ডাউন পেমেন্ট'],
  installment: ['Installment', 'কিস্তি'],
  milestone: ['Milestone', 'মাইলফলক'],
  charge: ['Charge', 'চার্জ'],
  vat: ['VAT', 'ভ্যাট'],
  floor: ['floor', 'তলা'],
  sft: ['sft', 'বর্গফুট'],
  unit: ['Unit', 'ইউনিট'],
  project: ['Project', 'প্রকল্প'],
  sale_no: ['Sale no.', 'বিক্রয় নং'],
  customer: ['Customer', 'গ্রাহক'],
  customer_sign: ['Customer’s signature', 'গ্রাহকের স্বাক্ষর'],
  authorised_sign: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

const OWN: Record<string, Record<string, [string, string]>> = {
  allotment_letter: {
    title: ['Allotment letter', 'বরাদ্দপত্র'],
    booking_no: ['Booking no.', 'বুকিং নং'],
    not_confirmed: [
      'Draft — this booking is not confirmed yet.',
      'খসড়া — এই বুকিং এখনও নিশ্চিত হয়নি।',
    ],
    allot_1: ['We are pleased to allot you unit', 'আমরা আনন্দের সাথে আপনাকে বরাদ্দ দিচ্ছি ইউনিট'],
    allot_2: ['The total price is', 'মোট মূল্য'],
    after_discount: ['after a discount of', 'ছাড় বাদে'],
    allot_3: ['It is payable as per the schedule below.', 'যা নিচের সূচি অনুযায়ী পরিশোধযোগ্য।'],
    allot_note: [
      'The allotment stands while installments are paid on time; late payments carry the late fee of the company’s policy.',
      'সময়মতো কিস্তি পরিশোধ সাপেক্ষে এই বরাদ্দ বহাল থাকবে; বিলম্বে পরিশোধে কোম্পানির নীতি অনুযায়ী বিলম্ব ফি প্রযোজ্য।',
    ],
  },
  sale_agreement: {
    title: ['Agreement for sale', 'বিক্রয় চুক্তিপত্র'],
    agreement_no: ['Agreement no.', 'চুক্তি নং'],
    parties: ['Parties', 'পক্ষসমূহ'],
    first_party: ['First party', 'প্রথম পক্ষ'],
    second_party: ['Second party', 'দ্বিতীয় পক্ষ'],
    developer: ['the developer', 'ডেভেলপার'],
    purchasers: ['the purchaser(s) named below', 'নিচে উল্লিখিত ক্রেতা'],
    property: ['The property', 'সম্পত্তি'],
    price: ['Price', 'মূল্য'],
    terms: ['Terms', 'শর্তাবলি'],
    clause_1: [
      'The first party sells and the second party buys the unit above at the price above, payable as per the schedule.',
      'প্রথম পক্ষ উপরোক্ত ইউনিট উপরোক্ত মূল্যে বিক্রয় করছে এবং দ্বিতীয় পক্ষ ক্রয় করছে, যা সূচি অনুযায়ী পরিশোধযোগ্য।',
    ],
    clause_2: [
      'Installments paid after their due date carry the late fee of the first party’s policy.',
      'নির্ধারিত তারিখের পরে পরিশোধিত কিস্তিতে প্রথম পক্ষের নীতি অনুযায়ী বিলম্ব ফি প্রযোজ্য।',
    ],
    clause_3: [
      'Milestone installments fall due when the first party reaches the milestone and informs the second party.',
      'মাইলফলক কিস্তি প্রথম পক্ষ মাইলফলক অর্জন করে দ্বিতীয় পক্ষকে জানালে প্রদেয় হবে।',
    ],
    clause_4: [
      'Possession is handed over and the deed registered after the price and charges are paid in full.',
      'সম্পূর্ণ মূল্য ও চার্জ পরিশোধের পর দখল হস্তান্তর ও দলিল রেজিস্ট্রি হবে।',
    ],
    clause_5: [
      'Cancellation and refund follow the first party’s cancellation policy in force on the date of this agreement.',
      'বাতিল ও ফেরত এই চুক্তির তারিখে প্রযোজ্য প্রথম পক্ষের বাতিল নীতি অনুযায়ী হবে।',
    ],
    clause_6: [
      'Registration costs, stamp duty and utility connection charges are borne by the second party.',
      'রেজিস্ট্রেশন খরচ, স্ট্যাম্প শুল্ক ও ইউটিলিটি সংযোগ চার্জ দ্বিতীয় পক্ষ বহন করবে।',
    ],
    first_party_sign: ['For the first party', 'প্রথম পক্ষের পক্ষে'],
    second_party_sign: ['Second party', 'দ্বিতীয় পক্ষ'],
    witness: ['Witness', 'সাক্ষী'],
  },
  customer_statement: {
    title: ['Customer statement', 'গ্রাহক বিবরণী'],
    as_of: ['As of', 'যে তারিখ পর্যন্ত'],
    total: ['Total price', 'মোট মূল্য'],
    paid: ['Paid', 'পরিশোধিত'],
    outstanding: ['Outstanding', 'অবশিষ্ট'],
    overdue: ['Overdue', 'বকেয়া'],
    ledger: ['Dues and payments', 'কিস্তি ও পরিশোধ'],
    particulars: ['Particulars', 'বিবরণ'],
    debit: ['Due', 'প্রদেয়'],
    credit: ['Paid', 'পরিশোধ'],
    balance: ['Balance', 'স্থিতি'],
    receipt: ['Payment, receipt', 'পরিশোধ, রসিদ'],
    pending: ['cheque not cleared yet', 'চেক এখনও নগদায়ন হয়নি'],
    totals: ['Totals', 'মোট'],
    advance_note: [
      'A negative balance is money held in advance; it pays the next installments.',
      'ঋণাত্মক স্থিতি মানে অগ্রিম জমা; এটি পরবর্তী কিস্তিতে সমন্বয় হবে।',
    ],
    upcoming: ['Coming installments', 'আসন্ন কিস্তি'],
    statement_note: [
      'This statement is generated by the system and needs no signature. Please tell us of any difference within 15 days.',
      'এই বিবরণী সিস্টেমে তৈরি, স্বাক্ষরের প্রয়োজন নেই। কোনো গরমিল থাকলে ১৫ দিনের মধ্যে জানান।',
    ],
  },
  handover_letter: {
    title: ['Handover letter', 'হস্তান্তরপত্র'],
    not_done: ['Draft — the handover is not complete yet.', 'খসড়া — হস্তান্তর এখনও সম্পন্ন হয়নি।'],
    handover_1: [
      'We hand over to you the possession of unit',
      'আমরা আপনার নিকট হস্তান্তর করছি ইউনিট',
    ],
    handover_2: ['on', 'তারিখ'],
    checklist: ['Checklist', 'চেকলিস্ট'],
    item: ['Item', 'বিষয়'],
    done: ['Done', 'সম্পন্ন'],
    note: ['Note', 'নোট'],
    item_keys: ['Keys handed over', 'চাবি হস্তান্তর'],
    item_electricity: ['Electricity meter', 'বিদ্যুৎ মিটার'],
    item_gas: ['Gas connection', 'গ্যাস সংযোগ'],
    item_water: ['Water connection', 'পানির সংযোগ'],
    item_fittings: ['Fittings checked', 'ফিটিংস যাচাই'],
    item_documents: ['Documents given', 'কাগজপত্র প্রদান'],
    no_dues: ['No dues remain on this unit.', 'এই ইউনিটে কোনো বকেয়া নেই।'],
    dues_open: ['Handed over with dues still open:', 'বকেয়া থাকা অবস্থায় হস্তান্তর:'],
    handover_3: [
      'From this date the upkeep of the unit and its utility bills are the owner’s.',
      'এই তারিখ থেকে ইউনিটের রক্ষণাবেক্ষণ ও ইউটিলিটি বিল মালিকের দায়িত্ব।',
    ],
  },
};

export const salesPrintTranslations: Translation[] = Object.entries(OWN).flatMap(
  ([template, own]) =>
    Object.entries({ ...COMMON, ...own }).flatMap(([key, [en, bn]]) => [
      { locale: 'en' as const, key: `${template}.${key}`, text: en },
      { locale: 'bn' as const, key: `${template}.${key}`, text: bn },
    ]),
);
