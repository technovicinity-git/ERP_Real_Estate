// Wireframes contract (P0-13, docs/14 §14): every complex screen has a wireframe with the
// standard sections, the README index lists it with the same status, and an "Approved"
// status is backed by an approval-log entry. A build task may start only when its
// wireframe is Approved.
import { readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readText, ROOT } from './helpers.js';

const DIR = 'docs/wireframes';

const REQUIRED = [
  'core-access-control.md',
  're-availability-grid.md',
  're-booking-wizard.md',
  're-sale-360.md',
  're-receive-payment.md',
  'acc-voucher-entry.md',
  'hr-payroll-run.md',
  'studio-form-designer.md',
  'studio-workflow-designer.md',
  'studio-report-builder.md',
  'studio-print-template-editor.md',
  'gh-boq-budget-editor.md',
  'gh-joint-account-dashboard.md',
  'gh-execution-task-board.md',
  'gh-replacement-wizard.md',
  'gh-lottery-draw.md',
  'gh-member-portal.md',
];

const SECTIONS = [
  '## 1. Purpose & context',
  '## 2. Layout',
  '## 3. States',
  '## 4. Interactions & keyboard',
  '## 5. Data & rules',
  '## 6. EN / BN',
  '## 7. Acceptance notes',
  '## 8. Open questions',
];

const STATUS = /\*\*Status:\*\* (Draft|Changes requested|Approved)\b/;
// Task ids may have a letter suffix (P1-04b) and phases a letter too (P5b-07).
const GATES = /\*\*Gates:\*\* (P\d+[a-z]?-\d+[a-z]?(?:, P\d+[a-z]?-\d+[a-z]?)*)/;

const files = readdirSync(path.join(ROOT, DIR)).filter(
  (f) => f.endsWith('.md') && f !== 'README.md' && !f.startsWith('_'),
);
const readme = readText(`${DIR}/README.md`);

/** README index rows: file → { gates, status }. */
const indexRows = new Map(
  [...readme.matchAll(/^\| \[([\w.-]+\.md)\]\(\1\) \| [^|]+ \| ([^|]+) \| ([^|]+) \|$/gm)].map(
    (m) => [m[1]!, { gates: m[2]!.trim(), status: m[3]!.trim() }],
  ),
);

describe('docs/wireframes', () => {
  it('has a wireframe for every complex screen in 14 §14 (and nothing unlisted)', () => {
    expect(files.sort()).toEqual([...REQUIRED].sort());
  });

  describe.each(REQUIRED)('%s', (file) => {
    const text = readText(`${DIR}/${file}`);

    it('states its status and the build task(s) it gates', () => {
      expect(text).toMatch(STATUS);
      expect(text).toMatch(GATES);
    });

    it('has the 8 standard sections, in order', () => {
      const positions = SECTIONS.map((s) => text.indexOf(`\n${s}\n`));
      expect(
        positions.filter((p) => p < 0),
        'missing sections',
      ).toEqual([]);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    });

    it('has an ASCII layout and at least one open question', () => {
      const layout = text.slice(text.indexOf('## 2. Layout'), text.indexOf('## 3. States'));
      expect(layout).toContain('```');
      const questions = text.slice(text.indexOf('## 8. Open questions'));
      expect(questions).toMatch(/\n1\. /);
    });

    it('never references role names for access (permission keys only, AGENTS rule 12)', () => {
      const purpose = text.slice(text.indexOf('## 1.'), text.indexOf('## 2.'));
      expect(purpose).toMatch(/\*\*Permissions:\*\*/);
      expect(purpose).not.toMatch(/\brole(s)?:/i);
    });

    it('is listed in the README index with the same status and gates', () => {
      const row = indexRows.get(file);
      expect(row, 'add it to the README index').toBeDefined();
      expect(row!.status).toBe(STATUS.exec(text)![1]);
      expect(row!.gates).toBe(GATES.exec(text)![1]);
    });

    it('is Approved only with an approval-log entry', () => {
      if (STATUS.exec(text)![1] !== 'Approved') return;
      // Approval log row: | 2026-12-05 | re-sale-360.md | Approved | reviewer | notes |
      const approved = readme
        .split('\n')
        .map((line) => line.split('|').map((cell) => cell.trim()))
        .some(
          ([, date, wireframe, decision]) =>
            /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && wireframe === file && decision === 'Approved',
        );
      expect(approved, `add an "Approved" row for ${file} to the README approval log`).toBe(true);
    });
  });
});
