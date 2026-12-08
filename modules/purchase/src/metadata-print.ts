// The purchase order print (P6-03), EN and BN: the order the supplier receives — supplier,
// delivery place, lines with unit, rate, discount, VAT and amount, totals in figures and words,
// payment terms and conditions, signatures. Handlebars over the record plus what
// `PurchaseService.orderPrintData` computes (`supplier`, `deliverTo`, `lines`). Printed with
// `print.pur_purchase_order` by someone who can read the order; editable in Studio.
import type { PrintTemplateInput, Translation } from '@nexus/core-metadata';

import { ENTITIES } from './purchase-service.js';

const t = (en: string, bn: string) => ({ en, bn });

export const ORDER_PRINT = 'pur_purchase_order';

export const orderPrintTemplate: PrintTemplateInput = {
  key: ORDER_PRINT,
  entity: ENTITIES.order,
  label: t('Purchase order', 'ক্রয়াদেশ'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 12, right: 12, bottom: 12, left: 12 },
  pageNumbers: true,
  locale: 'user',
  html: `
<header class="doc">
  <div>
    <div class="company">{{company.name}}</div>
    <div class="muted">{{company.address}}</div>
    {{#if company.bin}}<div class="muted">{{t "bin"}} {{company.bin}}</div>{{/if}}
  </div>
  <div class="right">
    <h1>{{t "title"}}</h1>
    <div><strong>{{record.doc_no}}</strong></div>
    <div class="muted">{{t "date"}}: {{date record.order_date}}</div>
  </div>
</header>
{{#ifEq record.status "draft"}}<p class="warn">{{t "draft"}}</p>{{/ifEq}}
{{#ifEq record.status "pending_approval"}}<p class="warn">{{t "pending"}}</p>{{/ifEq}}
{{#ifEq record.status "cancelled"}}<p class="warn">{{t "cancelled"}}</p>{{/ifEq}}
<div class="cards">
  <div>
    <span class="muted">{{t "to"}}</span>
    {{#if supplier}}<b>{{supplier.name}}</b>
    {{#if supplier.address}}<div>{{supplier.address}}</div>{{/if}}
    {{#if supplier.phone}}<div>{{t "phone"}}: {{supplier.phone}}</div>{{/if}}
    {{#if supplier.bin}}<div>{{t "bin"}}: {{supplier.bin}}</div>{{/if}}{{/if}}
  </div>
  <div>
    <span class="muted">{{t "deliver_to"}}</span>
    <b>{{deliverTo.name}}</b>
    {{#if deliverTo.address}}<div>{{deliverTo.address}}</div>{{/if}}
    {{#if record.expected_date}}<div>{{t "expected"}}: {{date record.expected_date}}</div>{{/if}}
    {{#if record.supplier_ref}}<div>{{t "your_ref"}}: {{record.supplier_ref}}</div>{{/if}}
  </div>
</div>
<p>{{t "intro"}}</p>
<table class="lines">
  <thead><tr><th>#</th><th>{{t "item"}}</th><th>{{t "unit"}}</th><th class="num">{{t "qty"}}</th><th class="num">{{t "rate"}}</th><th class="num">{{t "discount"}}</th><th class="num">{{t "vat"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{number no}}</td><td>{{code}} — {{name}}{{#if note}}<div class="muted">{{note}}</div>{{/if}}{{#if deliveryDate}}<div class="muted">{{t "deliver_by"}} {{date deliveryDate}}</div>{{/if}}</td><td>{{uom}}</td><td class="num">{{number qty}}</td><td class="num">{{number rate}}</td><td class="num">{{number discountPct}}%</td><td class="num">{{number vatPct}}%</td><td class="num">{{money amount}}</td></tr>{{/each}}
  </tbody>
  <tfoot>
    <tr><td colspan="7" class="num">{{t "subtotal"}}</td><td class="num">{{money record.subtotal}}</td></tr>
    <tr><td colspan="7" class="num">{{t "less_discount"}}</td><td class="num">{{money record.discount_total}}</td></tr>
    <tr><td colspan="7" class="num">{{t "add_vat"}}</td><td class="num">{{money record.vat_total}}</td></tr>
    <tr><td colspan="7" class="num">{{t "total"}}</td><td class="num">{{money record.total}}</td></tr>
  </tfoot>
</table>
<p><strong>{{t "in_words"}}:</strong> {{amountInWords record.total}}</p>
{{#if record.payment_terms}}<h2>{{t "payment_terms"}}</h2><p>{{record.payment_terms}}</p>{{/if}}
{{#if record.terms}}<h2>{{t "terms"}}</h2><p class="pre">{{record.terms}}</p>{{/if}}
<p class="muted">{{t "tax_note"}}</p>
<div class="signs"><div>{{t "prepared_by"}}</div><div>{{t "checked_by"}}</div><div>{{t "authorised"}}</div></div>`,
  css: `
body { font-size: 10pt; }
header.doc { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.company { font-size: 14pt; font-weight: 700; }
.muted { color: #555; font-size: 8.5pt; }
.right { text-align: right; }
h1 { font-size: 15pt; margin: 0 0 1mm; }
h2 { font-size: 10.5pt; margin: 4mm 0 1.5mm; border-bottom: 1px solid #bbb; padding-bottom: 1mm; }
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
.pre { white-space: pre-line; }
.signs { display: flex; justify-content: space-between; gap: 8mm; margin-top: 20mm; }
.signs div { flex: 1; border-top: 1px solid #333; padding-top: 1mm; text-align: center; font-size: 9pt; }
p { margin: 0 0 2mm; }
`,
};

const TEXT: Record<string, [string, string]> = {
  title: ['Purchase order', 'ক্রয়াদেশ'],
  date: ['Date', 'তারিখ'],
  bin: ['BIN', 'বিআইএন'],
  draft: ['DRAFT — not yet approved', 'খসড়া — এখনো অনুমোদিত নয়'],
  pending: ['Waiting for approval', 'অনুমোদনের অপেক্ষায়'],
  cancelled: ['CANCELLED', 'বাতিল'],
  to: ['To', 'প্রাপক'],
  phone: ['Phone', 'ফোন'],
  deliver_to: ['Deliver to', 'সরবরাহের স্থান'],
  expected: ['Expected by', 'প্রত্যাশিত তারিখ'],
  your_ref: ['Your reference', 'আপনার রেফারেন্স'],
  intro: [
    'Please supply the following items as per the terms below and quote this order number on your challan and bill.',
    'নিচের শর্ত অনুযায়ী নিম্নলিখিত মালামাল সরবরাহ করুন এবং চালান ও বিলে এই ক্রয়াদেশ নম্বর উল্লেখ করুন।',
  ],
  item: ['Item', 'পণ্য'],
  unit: ['Unit', 'একক'],
  qty: ['Quantity', 'পরিমাণ'],
  rate: ['Rate', 'দর'],
  discount: ['Discount', 'ছাড়'],
  vat: ['VAT', 'ভ্যাট'],
  amount: ['Amount', 'মূল্য'],
  deliver_by: ['Deliver by', 'সরবরাহের তারিখ'],
  subtotal: ['Subtotal', 'উপমোট'],
  less_discount: ['Less discount', 'বাদ: ছাড়'],
  add_vat: ['Add VAT', 'যোগ: ভ্যাট'],
  total: ['Total', 'মোট'],
  in_words: ['In words', 'কথায়'],
  payment_terms: ['Payment terms', 'পরিশোধের শর্ত'],
  terms: ['Terms and conditions', 'শর্তাবলি'],
  tax_note: [
    'VAT and income tax are deducted at source from the bill where the law requires.',
    'আইন অনুযায়ী প্রযোজ্য ক্ষেত্রে বিল থেকে উৎসে ভ্যাট ও আয়কর কর্তন করা হবে।',
  ],
  prepared_by: ['Prepared by', 'প্রস্তুতকারী'],
  checked_by: ['Checked by', 'যাচাইকারী'],
  authorised: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

export const printTranslations: Translation[] = Object.entries(TEXT).flatMap(([key, [en, bn]]) => [
  { locale: 'en' as const, key: `${ORDER_PRINT}.${key}`, text: en },
  { locale: 'bn' as const, key: `${ORDER_PRINT}.${key}`, text: bn },
]);
