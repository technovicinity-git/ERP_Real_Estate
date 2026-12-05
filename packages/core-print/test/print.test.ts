// Print engine (P2-14 AC): money receipt sample → PDF with the Bangla font; amounts in words
// EN/BN; Bangla digits; QR/barcode; templates can't run scripts or call unknown helpers.
import { PrintTemplateSchema } from '@nexus/core-metadata';
import { afterAll, describe, expect, it } from 'vitest';

import { amountInWords, barcodeSvg, PrintTemplateError, qrSvg, renderPrint } from '../src/index.js';
import { PdfRenderer } from '../src/pdf.js';

describe('amountInWords', () => {
  it.each([
    ['0', 'Taka Zero Only', 'শূন্য টাকা মাত্র'],
    ['1', 'Taka One Only', 'এক টাকা মাত্র'],
    [
      '125000.50',
      'Taka One Lakh Twenty-Five Thousand and Paisa Fifty Only',
      'এক লক্ষ পঁচিশ হাজার টাকা পঞ্চাশ পয়সা মাত্র',
    ],
    [
      '10629250',
      'Taka One Crore Six Lakh Twenty-Nine Thousand Two Hundred Fifty Only',
      'এক কোটি ছয় লক্ষ ঊনত্রিশ হাজার দুইশত পঞ্চাশ টাকা মাত্র',
    ],
    [
      '1500000000.99',
      'Taka One Hundred Fifty Crore and Paisa Ninety-Nine Only',
      'একশত পঞ্চাশ কোটি টাকা নিরানব্বই পয়সা মাত্র',
    ],
    ['99.995', 'Taka One Hundred Only', 'একশত টাকা মাত্র'],
  ])('%s', (amount, en, bn) => {
    expect(amountInWords(amount, 'en')).toBe(en);
    expect(amountInWords(amount, 'bn')).toBe(bn);
  });
});

describe('codes', () => {
  it('QR and Code 128 render as inline SVG with an accessible label', () => {
    expect(qrSvg('MR-2026-27-00001')).toMatch(/^<svg [^>]*aria-label="MR-2026-27-00001"/);
    const bar = barcodeSvg('MR-0042');
    expect(bar).toContain('aria-label="MR-0042"');
    // Start (B) + 7 chars + checksum + stop = 10 symbols, 3 bars each (stop has 4).
    expect(bar.match(/M\d+ 0h/g)).toHaveLength(31);
  });
});

const receipt = PrintTemplateSchema.parse({
  key: 'money_receipt.default',
  entity: 'real_estate.collection',
  label: { en: 'Money receipt', bn: 'মানি রিসিট' },
  paper: 'A5',
  orientation: 'landscape',
  html: `<div class="receipt">
    <h1>{{t "title"}}</h1>
    <p class="no">{{doc_no}} · {{date receipt_date}}</p>
    <p>{{t "received_from"}}: <strong>{{customer}}</strong></p>
    <p class="amount">{{money amount}}</p>
    <p class="words">{{amountInWords amount}}</p>
    <table>{{#each lines}}<tr><td>{{bnDigits @index}}</td><td>{{item}}</td><td>{{money amount}}</td></tr>{{/each}}</table>
    {{#ifEq mode "cheque"}}<p>{{t "cheque"}} {{cheque_no}}</p>{{/ifEq}}
    {{qr doc_no}} {{barcode doc_no}}
  </div>`,
  css: '.receipt { font-size: 12pt } .amount { font-size: 18pt; font-weight: 700 }',
  footer: '<p>{{company.name}}</p>',
});

const data = {
  record: {
    doc_no: 'MR-2026-27-00001',
    receipt_date: '2026-12-04',
    customer: 'আবদুর রহমান <script>alert(1)</script>',
    amount: '125000.50',
    mode: 'cheque',
    cheque_no: 'CHQ-0042',
  },
  children: { lines: [{ item: 'কিস্তি ৩', amount: '125000.50' }] },
  company: { name: 'নেক্সাস ডেভেলপারস লিমিটেড' },
  today: '2026-12-04',
};
const bn = {
  locale: 'bn' as const,
  translations: { title: 'মানি রিসিট', received_from: 'প্রাপ্তি', cheque: 'চেক নং' },
};

describe('renderPrint', () => {
  it('renders Bangla with Bangla digits, money and words; escapes values', () => {
    const { html, footerHtml } = renderPrint(receipt, data, bn);
    expect(html).toContain('<html lang="bn">');
    expect(html).toContain('৳১,২৫,০০০.৫০');
    expect(html).toContain('এক লক্ষ পঁচিশ হাজার টাকা পঞ্চাশ পয়সা মাত্র');
    expect(html).toContain('০৪ ডিসে ২০২৬');
    expect(html).toContain('চেক নং CHQ-0042');
    expect(html).toContain('&lt;script&gt;'); // escaped, never executed
    expect(html).not.toContain('<script>alert');
    expect(html).toMatch(/script-src 'none'/);
    expect(html).toContain("font-family:'Noto Sans Bengali'");
    expect(html).toContain('@page{size:210mm 148mm;margin:15mm 15mm 15mm 15mm;}');
    expect(footerHtml).toContain('নেক্সাস ডেভেলপারস লিমিটেড');
    expect(footerHtml).toContain('class="pageNumber"');
  });

  it('templates can call only the known helpers (no lookups of prototypes either)', () => {
    const evil = PrintTemplateSchema.parse({
      ...receipt,
      html: '{{log "x"}}{{#with this}}{{constructor.name}}{{/with}}',
    });
    expect(() => renderPrint(evil, data, bn)).toThrow(PrintTemplateError);
    const proto = PrintTemplateSchema.parse({
      ...receipt,
      html: '[{{constructor}}][{{__proto__}}]',
    });
    expect(renderPrint(proto, data, bn).html).toContain('<body>[][]</body>');
    expect(() =>
      PrintTemplateSchema.parse({ ...receipt, html: '<img src=x onerror=alert(1)>' }),
    ).toThrow(/Scripts/);
  });
});

describe('PDF', () => {
  const pdf = new PdfRenderer();
  afterAll(() => pdf.close());

  it('the money receipt prints as an A5 landscape PDF with the Bangla font embedded', async () => {
    const doc = renderPrint(receipt, data, bn);
    const bytes = await pdf.render(doc, { paper: receipt, marginsMm: receipt.marginsMm });
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    const raw = bytes.toString('latin1');
    // The Bangla text is set in the embedded Noto Sans Bengali (subset), not a fallback font.
    expect(raw).toMatch(/\/FontName \/[A-Z]{6}\+NotoSansBengali/);
    // A5 landscape: 595.28 × 419.53 pt media box.
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(raw)!;
    expect(Math.round(Number(box[1]))).toBe(595);
    expect(Math.round(Number(box[2]))).toBe(420);
    expect(raw.match(/\/Type \/Page\b/g)).toHaveLength(1);
  }, 60_000);
});
