// Print template checks for the Studio editor (P3-11): line-level parse errors, unknown helpers
// and variables, scripts, English text outside {{t}}.
import { describe, expect, it } from 'vitest';

import { lintTemplate } from '../src/index.js';

const roots = ['doc_no', 'amount', 'mode', 'installments'];
const lint = (html: string) => lintTemplate({ html }, { roots });

describe('lintTemplate', () => {
  it('accepts a template using known helpers, fields and each-scoped names', () => {
    const html = [
      '<h1>{{t "money_receipt.title"}}</h1>',
      '<p>{{doc_no}} {{money amount}} {{amountInWords amount}} {{company.name}}</p>',
      '{{#ifEq mode "cheque"}}<b>{{t "cheque"}}</b>{{/ifEq}}',
      '{{#each installments}}<td>{{due_date}} {{@index}}</td>{{/each}}',
      '{{qr doc_no}}',
    ].join('\n');
    expect(lint(html)).toEqual([]);
  });

  it('reports a parse error with its line', () => {
    const [issue] = lint('<p>{{doc_no}}</p>\n{{#ifEq mode "cheque"}}\n<b>x</b>');
    expect(issue).toMatchObject({ level: 'error', code: 'parse' });
    expect(issue!.line).toBeGreaterThanOrEqual(2);
  });

  it('refuses unknown helpers, unknown variables and scripts', () => {
    expect(lint('{{lookup doc_no "x"}}')[0]).toMatchObject({ code: 'helper' });
    expect(lint('<p>{{t "a"}}</p>\n{{nope}}')[0]).toMatchObject({
      code: 'variable',
      line: 2,
      column: 3,
    });
    const script = lint('<script>alert(1)</script>');
    expect(script.map((i) => i.code)).toContain('script');
  });

  it('warns about English text outside {{t}}', () => {
    const [issue] = lint('<p>Received with thanks {{doc_no}}</p>');
    expect(issue).toMatchObject({ level: 'warning', code: 'hardcoded_text' });
  });
});
