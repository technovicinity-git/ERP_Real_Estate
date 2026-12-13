// BD compliance prints (P8-03), EN and BN: the certificate of VAT (VDS) or income tax (TDS)
// deducted at source given to a supplier — the deducting company with BIN / TIN, the supplier
// with BIN / TIN, each deduction (document, date, value, rate, amount) with the challan that
// deposited it, the total in figures and words. Handlebars over the record plus what
// `BdService.certificatePrintData` computes. The NBR Mushak-6.6 layout of the VDS certificate
// comes with P8-02. Editable in Studio.
import type { PrintTemplateInput, Translation } from '@nexus/core-metadata';

import { ENTITIES } from './common.js';

const t = (en: string, bn: string) => ({ en, bn });

export const CERTIFICATE_PRINT = 'bd_certificate';

const CSS = `
body { font-size: 10pt; }
header.doc { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.company { font-size: 14pt; font-weight: 700; }
.muted { color: #555; font-size: 8.5pt; }
.right { text-align: right; }
h1 { font-size: 14pt; margin: 0 0 1mm; }
table { width: 100%; border-collapse: collapse; }
.lines th { background: #f2f2f2; font-weight: 600; }
.lines th, .lines td { border: 1px solid #ccc; padding: 1.2mm 1.5mm; text-align: left; vertical-align: top; }
.lines tfoot td { font-weight: 700; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cards { display: flex; gap: 3mm; margin: 0 0 3mm; }
.cards div { flex: 1; border: 1px solid #ccc; padding: 2mm; }
.cards b { display: block; font-size: 11pt; }
.warn { border: 1px solid #b45309; color: #b45309; padding: 2mm; font-weight: 600; }
.signs { display: flex; justify-content: flex-end; margin-top: 22mm; }
.signs div { width: 70mm; border-top: 1px solid #333; padding-top: 1mm; text-align: center; font-size: 9pt; }
p { margin: 0 0 2mm; }
`;

export const certificatePrintTemplate: PrintTemplateInput = {
  key: CERTIFICATE_PRINT,
  entity: ENTITIES.certificate,
  label: t('Deduction certificate', 'কর্তন সনদ'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 14, right: 14, bottom: 14, left: 14 },
  pageNumbers: true,
  locale: 'user',
  html: `
<header class="doc">
  <div>
    <div class="company">{{company.name}}</div>
    <div class="muted">{{company.address}}</div>
    {{#if company.bin}}<div class="muted">{{t "bin"}} {{company.bin}}</div>{{/if}}
    {{#if company.tin}}<div class="muted">{{t "tin"}} {{company.tin}}</div>{{/if}}
  </div>
  <div class="right">
    <h1>{{#ifEq record.kind "vds"}}{{t "title_vds"}}{{/ifEq}}{{#ifEq record.kind "tds"}}{{t "title_tds"}}{{/ifEq}}</h1>
    <div><strong>{{record.doc_no}}</strong></div>
    <div class="muted">{{t "date"}}: {{date record.issue_date}}</div>
  </div>
</header>
{{#ifEq record.status "draft"}}<p class="warn">{{t "draft"}}</p>{{/ifEq}}
{{#ifEq record.status "cancelled"}}<p class="warn">{{t "cancelled"}}</p>{{/ifEq}}
<div class="cards">
  <div>
    <span class="muted">{{t "supplier"}}</span>
    {{#if supplier}}<b>{{supplier.name}}</b>
    {{#if supplier.address}}<div>{{supplier.address}}</div>{{/if}}
    {{#if supplier.bin}}<div>{{t "bin"}}: {{supplier.bin}}</div>{{/if}}
    {{#if supplier.tin}}<div>{{t "tin"}}: {{supplier.tin}}</div>{{/if}}{{/if}}
  </div>
  <div>
    {{#if record.period_from}}<div>{{t "period"}}: <b>{{date record.period_from}} – {{date record.period_to}}</b></div>{{/if}}
  </div>
</div>
<p>{{t "certify"}}</p>
<table class="lines">
  <thead><tr><th>#</th><th>{{t "document"}}</th><th>{{t "doc_date"}}</th><th class="num">{{t "value"}}</th><th class="num">{{t "rate"}}</th><th class="num">{{t "deducted"}}</th><th>{{t "challan"}}</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{number no}}</td><td>{{docNo}}</td><td>{{date date}}</td><td class="num">{{money base}}</td><td class="num">{{#if rate}}{{number rate}}%{{/if}}</td><td class="num">{{money amount}}</td><td>{{#if challanNo}}{{challanNo}} · {{date challanDate}}{{else}}<span class="muted">{{t "not_deposited"}}</span>{{/if}}</td></tr>{{/each}}
  </tbody>
  <tfoot>
    <tr><td colspan="3" class="num">{{t "total"}}</td><td class="num">{{money record.base_amount}}</td><td></td><td class="num">{{money record.amount}}</td><td></td></tr>
  </tfoot>
</table>
<p><strong>{{t "in_words"}}:</strong> {{amountInWords record.amount}}</p>
{{#if record.note}}<p>{{record.note}}</p>{{/if}}
<div class="signs"><div>{{t "authorised"}}</div></div>`,
  css: CSS,
};

const TEXT: Record<string, [string, string]> = {
  title_vds: ['Certificate of VAT deducted at source', 'উৎসে ভ্যাট কর্তন সনদ'],
  title_tds: ['Certificate of tax deducted at source', 'উৎসে কর কর্তন সনদ'],
  date: ['Date', 'তারিখ'],
  bin: ['BIN', 'বিআইএন'],
  tin: ['TIN', 'টিআইএন'],
  draft: ['DRAFT — not yet issued', 'খসড়া — এখনো জারি হয়নি'],
  cancelled: ['CANCELLED', 'বাতিল'],
  supplier: ['Deducted from', 'যার কাছ থেকে কর্তন'],
  period: ['Period', 'সময়কাল'],
  certify: [
    'This is to certify that the amounts below were deducted at source from payments to the supplier named above.',
    'এই মর্মে প্রত্যয়ন করা যাচ্ছে যে উপরে উল্লিখিত সরবরাহকারীকে পরিশোধ থেকে নিচের অঙ্কগুলো উৎসে কর্তন করা হয়েছে।',
  ],
  document: ['Bill', 'বিল'],
  doc_date: ['Date', 'তারিখ'],
  value: ['Value before VAT', 'ভ্যাট ছাড়া মূল্য'],
  rate: ['Rate', 'হার'],
  deducted: ['Deducted', 'কর্তিত'],
  challan: ['Deposited by challan', 'যে চালানে জমা'],
  not_deposited: ['Not yet deposited', 'এখনো জমা হয়নি'],
  total: ['Total', 'মোট'],
  in_words: ['In words', 'কথায়'],
  authorised: ['Authorised signature and seal', 'অনুমোদিত স্বাক্ষর ও সিল'],
};

export const printTranslations: Translation[] = Object.entries(TEXT).flatMap(([k, [en, bn]]) => [
  { locale: 'en' as const, key: `${CERTIFICATE_PRINT}.${k}`, text: en },
  { locale: 'bn' as const, key: `${CERTIFICATE_PRINT}.${k}`, text: bn },
]);
