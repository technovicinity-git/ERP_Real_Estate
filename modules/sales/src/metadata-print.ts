// Sales prints (P7-06), EN and BN: the tax invoice the customer receives — seller and buyer with
// BIN, lines with unit, rate, discount, VAT and amount, totals in figures and words, due date —
// and the money receipt (amount, VDS / AIT deducted, the invoices it settles). Handlebars over
// the record plus what `SettlementService.invoicePrintData` / `receiptPrintData` compute. The
// NBR Mushak-6.3 format comes with BD compliance (P8). Editable in Studio.
import type { PrintTemplateInput, Translation } from '@nexus/core-metadata';

import { ENTITIES } from './common.js';

const t = (en: string, bn: string) => ({ en, bn });

export const INVOICE_PRINT = 'sal_invoice';
export const RECEIPT_PRINT = 'sal_receipt';

const CSS = `
body { font-size: 10pt; }
header.doc { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.company { font-size: 14pt; font-weight: 700; }
.muted { color: #555; font-size: 8.5pt; }
.right { text-align: right; }
h1 { font-size: 15pt; margin: 0 0 1mm; }
table { width: 100%; border-collapse: collapse; }
.lines th { background: #f2f2f2; font-weight: 600; }
.lines th, .lines td { border: 1px solid #ccc; padding: 1.2mm 1.5mm; text-align: left; vertical-align: top; }
.lines tfoot td { font-weight: 600; }
.lines tfoot tr:last-child td { font-weight: 700; font-size: 11pt; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cards { display: flex; gap: 3mm; margin: 0 0 3mm; }
.cards div { flex: 1; border: 1px solid #ccc; padding: 2mm; }
.cards b { display: block; font-size: 11pt; }
.warn { border: 1px solid #b45309; color: #b45309; padding: 2mm; font-weight: 600; }
.signs { display: flex; justify-content: space-between; gap: 8mm; margin-top: 20mm; }
.signs div { flex: 1; border-top: 1px solid #333; padding-top: 1mm; text-align: center; font-size: 9pt; }
p { margin: 0 0 2mm; }
`;

const header = (dateField: string) => `
<header class="doc">
  <div>
    <div class="company">{{company.name}}</div>
    <div class="muted">{{company.address}}</div>
    {{#if company.bin}}<div class="muted">{{t "bin"}} {{company.bin}}</div>{{/if}}
  </div>
  <div class="right">
    <h1>{{t "title"}}</h1>
    <div><strong>{{record.doc_no}}</strong></div>
    <div class="muted">{{t "date"}}: {{date record.${dateField}}}</div>
  </div>
</header>
{{#ifEq record.status "draft"}}<p class="warn">{{t "draft"}}</p>{{/ifEq}}
{{#ifEq record.status "cancelled"}}<p class="warn">{{t "cancelled"}}</p>{{/ifEq}}`;

export const invoicePrintTemplate: PrintTemplateInput = {
  key: INVOICE_PRINT,
  entity: ENTITIES.invoice,
  label: t('Sales invoice', 'বিক্রয় চালান'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 12, right: 12, bottom: 12, left: 12 },
  pageNumbers: true,
  locale: 'user',
  html: `${header('invoice_date')}
<div class="cards">
  <div>
    <span class="muted">{{t "bill_to"}}</span>
    {{#if customer}}<b>{{customer.name}}</b>
    {{#if customer.address}}<div>{{customer.address}}</div>{{/if}}
    {{#if customer.phone}}<div>{{t "phone"}}: {{customer.phone}}</div>{{/if}}
    {{#if customer.bin}}<div>{{t "bin"}}: {{customer.bin}}</div>{{/if}}{{/if}}
  </div>
  <div>
    {{#if record.due_date}}<div>{{t "due"}}: <b>{{date record.due_date}}</b></div>{{/if}}
    {{#if record.reference}}<div>{{t "your_ref"}}: {{record.reference}}</div>{{/if}}
  </div>
</div>
<table class="lines">
  <thead><tr><th>#</th><th>{{t "item"}}</th><th>{{t "unit"}}</th><th class="num">{{t "qty"}}</th><th class="num">{{t "rate"}}</th><th class="num">{{t "discount"}}</th><th class="num">{{t "vat"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{number no}}</td><td>{{#if code}}{{code}} — {{/if}}{{name}}{{#if note}}<div class="muted">{{note}}</div>{{/if}}</td><td>{{uom}}</td><td class="num">{{number qty}}</td><td class="num">{{number rate}}</td><td class="num">{{number discountPct}}%</td><td class="num">{{number vatPct}}%</td><td class="num">{{money amount}}</td></tr>{{/each}}
  </tbody>
  <tfoot>
    <tr><td colspan="7" class="num">{{t "taxable"}}</td><td class="num">{{money record.taxable_total}}</td></tr>
    <tr><td colspan="7" class="num">{{t "add_vat"}}</td><td class="num">{{money record.vat_total}}</td></tr>
    <tr><td colspan="7" class="num">{{t "total"}}</td><td class="num">{{money record.total}}</td></tr>
  </tfoot>
</table>
<p><strong>{{t "in_words"}}:</strong> {{amountInWords record.total}}</p>
{{#if record.note}}<p>{{record.note}}</p>{{/if}}
<p class="muted">{{t "thanks"}}</p>
<div class="signs"><div>{{t "received_by"}}</div><div>{{t "authorised"}}</div></div>`,
  css: CSS,
};

export const receiptPrintTemplate: PrintTemplateInput = {
  key: RECEIPT_PRINT,
  entity: ENTITIES.receipt,
  label: t('Money receipt', 'মানি রিসিপ্ট'),
  paper: 'A5',
  orientation: 'landscape',
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
  pageNumbers: false,
  locale: 'user',
  html: `${header('receipt_date')}
<p>{{t "received_from"}} <b>{{customer.name}}</b> {{t "the_sum"}} <b>{{money record.amount}}</b> ({{amountInWords record.amount}}) {{t "by"}} {{t record.method}}{{#if record.reference_no}} · {{record.reference_no}}{{/if}}, {{t "into"}} {{depositAccount}}.</p>
<table class="lines">
  <tbody>
    <tr><td>{{t "received"}}</td><td class="num">{{money record.amount}}</td></tr>
    {{#if record.vds_amount}}<tr><td>{{t "vds"}}</td><td class="num">{{money record.vds_amount}}</td></tr>{{/if}}
    {{#if record.ait_amount}}<tr><td>{{t "ait"}}</td><td class="num">{{money record.ait_amount}}</td></tr>{{/if}}
    <tr><td><b>{{t "settles"}}</b></td><td class="num"><b>{{money record.settled}}</b></td></tr>
  </tbody>
</table>
{{#if invoices.length}}<p class="muted">{{t "against"}}: {{#each invoices}}{{docNo}} ({{money amount}}){{#unless @last}}, {{/unless}}{{/each}}</p>{{/if}}
<div class="signs"><div>{{t "received_by"}}</div><div>{{t "authorised"}}</div></div>`,
  css: CSS,
};

const INVOICE_TEXT: Record<string, [string, string]> = {
  title: ['Tax invoice', 'কর চালান'],
  date: ['Date', 'তারিখ'],
  bin: ['BIN', 'বিআইএন'],
  draft: ['DRAFT — not yet posted', 'খসড়া — এখনো পোস্ট হয়নি'],
  cancelled: ['CANCELLED', 'বাতিল'],
  bill_to: ['Bill to', 'ক্রেতা'],
  phone: ['Phone', 'ফোন'],
  due: ['Due by', 'পরিশোধের শেষ তারিখ'],
  your_ref: ['Your reference', 'আপনার রেফারেন্স'],
  item: ['Item / service', 'পণ্য / সেবা'],
  unit: ['Unit', 'একক'],
  qty: ['Quantity', 'পরিমাণ'],
  rate: ['Rate', 'দর'],
  discount: ['Discount', 'ছাড়'],
  vat: ['VAT', 'ভ্যাট'],
  amount: ['Amount', 'মূল্য'],
  taxable: ['Value before VAT', 'ভ্যাট ছাড়া মূল্য'],
  add_vat: ['Add VAT', 'যোগ: ভ্যাট'],
  total: ['Total', 'মোট'],
  in_words: ['In words', 'কথায়'],
  thanks: ['Thank you for your business.', 'আপনার সাথে ব্যবসার জন্য ধন্যবাদ।'],
  received_by: ['Received by', 'গ্রহণকারী'],
  authorised: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

const RECEIPT_TEXT: Record<string, [string, string]> = {
  title: ['Money receipt', 'মানি রিসিপ্ট'],
  date: ['Date', 'তারিখ'],
  bin: ['BIN', 'বিআইএন'],
  draft: ['DRAFT — not yet posted', 'খসড়া — এখনো পোস্ট হয়নি'],
  cancelled: ['CANCELLED', 'বাতিল'],
  received_from: ['Received with thanks from', 'ধন্যবাদের সাথে গৃহীত হলো'],
  the_sum: ['the sum of', 'এর কাছ থেকে'],
  by: ['by', 'মাধ্যম'],
  into: ['into', 'জমা'],
  cash: ['cash', 'নগদ'],
  bank_transfer: ['bank transfer', 'ব্যাংক ট্রান্সফার'],
  cheque: ['cheque', 'চেক'],
  mobile: ['mobile banking', 'মোবাইল ব্যাংকিং'],
  received: ['Received', 'প্রাপ্ত'],
  vds: ['VAT deducted at source (VDS)', 'উৎসে কর্তিত ভ্যাট (ভিডিএস)'],
  ait: ['Income tax deducted (AIT)', 'কর্তিত আয়কর (এআইটি)'],
  settles: ['Settles', 'নিষ্পত্তি'],
  against: ['Against', 'যার বিপরীতে'],
  received_by: ['Received by', 'গ্রহণকারী'],
  authorised: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

const translations = (key: string, text: Record<string, [string, string]>): Translation[] =>
  Object.entries(text).flatMap(([k, [en, bn]]) => [
    { locale: 'en' as const, key: `${key}.${k}`, text: en },
    { locale: 'bn' as const, key: `${key}.${k}`, text: bn },
  ]);

export const printTranslations: Translation[] = [
  ...translations(INVOICE_PRINT, INVOICE_TEXT),
  ...translations(RECEIPT_PRINT, RECEIPT_TEXT),
];
