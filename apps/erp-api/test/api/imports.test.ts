// Import wizard end to end (P2-17 AC): a 10,000-row CSV into a custom entity — preview with the
// suggested mapping, the worker job (rules of the API, lookups by code/name, defaults, formulas),
// an error workbook for the invalid rows; XLSX input; duplicates fail only their row; permissions.
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { LocalStorageDriver, storageKey } from '@nexus/core-files';
import { NumberingService } from '@nexus/core-numbering';
import { files, newId } from '@nexus/db';
import { importFileLoader, importJobHandler } from '@nexus/engine';
import { sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';
import { DEPARTMENT, EMPLOYEE, install, SITE_VISIT, testPackage } from '../support/metadata.js';

const CSV = 'text/csv';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
const storage = new LocalStorageDriver(path.join(tmpdir(), `nexus-import-${Date.now()}`));

/** Stores a file as uploaded by the user (what POST /files does). */
async function stored(userId: string, name: string, mime: string, body: Buffer): Promise<string> {
  const id = newId();
  const at = new Date();
  const key = storageKey(world.tenantId, id, at);
  const put = await storage.put(key, Readable.from([body]), 50 * 1024 * 1024);
  await world.owner.db.insert(files).values({
    id,
    tenantId: world.tenantId,
    storage: 'local',
    storageKey: key,
    originalName: name,
    mime,
    size: put.size,
    sha256: put.sha256 ?? createHash('sha256').update(body).digest('hex'),
    scanStatus: 'clean',
    uploadedBy: userId,
    createdAt: at,
  });
  return id;
}

/** Runs the worker's handler for a job, then reads the job back through the API. */
async function runJob(jobId: string) {
  const handler = importJobHandler({
    db: world.app.db,
    metadata: built.metadata,
    storage,
    loadFile: importFileLoader(world.app.db, storage),
    issueNumber: (tx, input) => new NumberingService({ prefixOf: () => 'X' }).next(tx, input),
  });
  await handler({ jobId }, { tenantId: world.tenantId });
  const res = await admin.get(`/jobs/${jobId}`);
  expect(res.status).toBe(200);
  return (
    res.body as {
      job: {
        status: string;
        result: Record<string, number> | null;
        resultFileId: string | null;
        error: string | null;
      };
    }
  ).job;
}

async function errorRows(fileId: string) {
  const [row] = await world.owner.db
    .select()
    .from(files)
    .where(sql`${files.id} = ${fileId}`);
  const chunks: Buffer[] = [];
  for await (const c of await storage.get(row!.storageKey))
    chunks.push(Buffer.from(c as Uint8Array));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(chunks) as never);
  const rows: string[][] = [];
  wb.worksheets[0]!.eachRow((r) =>
    rows.push(
      (r.values as unknown[])
        .slice(1)
        .map((v) =>
          v === null || v === undefined
            ? ''
            : typeof v === 'object'
              ? JSON.stringify(v)
              : String(v as string | number),
        ),
    ),
  );
  return rows;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  await install(world, testPackage(1));
  built = await buildAuthApp(world, { storage });
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.41';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  const dept = await admin.post(`/e/${DEPARTMENT}`, { code: 'SALES', name: 'Sales' });
  expect(dept.status, JSON.stringify(dept.body)).toBe(201);
  const emp = await admin.post(`/e/${EMPLOYEE}`, {
    code: 'E-001',
    full_name: 'Karim Ahmed',
    joining_date: '2026-01-15',
  });
  expect(emp.status, JSON.stringify(emp.body)).toBe(201);
}, 120_000);

afterAll(async () => {
  await world?.close();
});

describe('10k-row CSV with invalid rows', () => {
  let fileId: string;
  // Every 100th row is broken, in one of four ways in turn: 100 invalid rows in all.
  const lines = ['Visitor,Phone,Date,Paid by,Cheque no.,Budget,Host'];
  for (let i = 0; i < 10_000; i++) {
    const n = String(i).padStart(5, '0');
    const bad = i % 100 === 0 ? (i / 100) % 4 : -1;
    lines.push(
      [
        `"Visitor ${n}, Dhaka"`,
        bad === 0 ? 'not-a-phone' : `0171${String(i).padStart(7, '0')}`,
        bad === 1 ? '2026-13-45' : '2026-11-30',
        bad === 2 ? 'Cheque' : 'cash',
        '',
        `"1,${String(i % 1000).padStart(3, '0')}.50"`,
        bad === 3 ? 'E-404' : i % 2 ? 'E-001' : 'karim ahmed',
      ].join(','),
    );
  }

  it('previews the headers, a sample and a suggested mapping', async () => {
    fileId = await stored(
      world.adminId,
      'visits.csv',
      CSV,
      Buffer.from(lines.join('\r\n'), 'utf8'),
    );
    const res = await admin.post(`/e/${SITE_VISIT}/import/preview`, { fileId });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as {
      headers: string[];
      sample: string[][];
      totalRows: number;
      suggested: Record<string, string | null>;
      fields: { key: string }[];
    };
    expect(body.headers).toEqual([
      'Visitor',
      'Phone',
      'Date',
      'Paid by',
      'Cheque no.',
      'Budget',
      'Host',
    ]);
    expect(body.totalRows).toBe(10_000);
    expect(body.sample[1]).toEqual([
      'Visitor 00001, Dhaka',
      '01710000001',
      '2026-11-30',
      'cash',
      '',
      '1,001.50',
      'E-001',
    ]);
    expect(body.suggested).toEqual({
      Visitor: 'visitor',
      Phone: 'phone',
      Date: 'visited_on',
      'Paid by': 'mode',
      'Cheque no.': 'cheque_no',
      Budget: 'budget',
      Host: 'host_id',
    });
    // Computed fields and child tables can't be imported.
    expect(body.fields.map((f) => f.key)).not.toContain('budget_with_vat');
    expect(body.fields.map((f) => f.key)).not.toContain('lines');
  });

  it('refuses a mapping to unknown or computed fields', async () => {
    const res = await admin.post(`/e/${SITE_VISIT}/import`, {
      fileId,
      mapping: { Visitor: 'visitor', Budget: 'budget_with_vat', Nope: 'phone' },
    });
    expectError(res, 400, 'VALIDATION_FAILED');
    const paths = (
      res.body as { error: { details: { path: string; code: string }[] } }
    ).error.details.map((d) => `${d.path}:${d.code}`);
    expect(paths).toEqual(
      expect.arrayContaining(['mapping.Budget:unknown_field', 'mapping.Nope:unknown_column']),
    );
  });

  it('imports the valid rows and writes the invalid ones to an error workbook', async () => {
    const mapping = {
      Visitor: 'visitor',
      Phone: 'phone',
      Date: 'visited_on',
      'Paid by': 'mode',
      'Cheque no.': 'cheque_no',
      Budget: 'budget',
      Host: 'host_id',
    };
    const res = await admin.post(`/e/${SITE_VISIT}/import`, { fileId, mapping });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const job = await runJob((res.body as { jobId: string }).jobId);
    expect(job.status, job.error ?? '').toBe('done');
    const rows = await errorRows(job.resultFileId!);
    expect(job.result, JSON.stringify(rows.slice(0, 6))).toEqual({
      total: 10_000,
      imported: 9_900,
      failed: 100,
    });

    const count = await world.owner.db.execute<{ n: number; hosts: number; budget: string }>(
      sql`select count(*)::int as n, count(host_id)::int as hosts, max(budget)::text as budget from x_site_visit where deleted_at is null`,
    );
    expect(count.rows[0]).toEqual({ n: 9_900, hosts: 9_900, budget: '1999.50' });
    const one = await world.owner.db.execute<{
      visitor: string;
      budget: string;
      mode: string;
      created_by: string;
    }>(
      sql`select visitor, budget::text, mode, created_by from x_site_visit where visitor = 'Visitor 00001, Dhaka'`,
    );
    expect(one.rows[0]).toEqual({
      visitor: 'Visitor 00001, Dhaka',
      budget: '1001.50',
      mode: 'cash',
      created_by: world.adminId,
    });
    // Formulas work on imported values.
    const listed = await admin.get(`/e/${SITE_VISIT}?q=${encodeURIComponent('Visitor 00999')}`);
    expect((listed.body as { data: { budget_with_vat: string }[] }).data[0]!.budget_with_vat).toBe(
      '2299.43',
    );
    // Audited like any create; automations get a record event for each row.
    const audit = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_log where entity = ${SITE_VISIT} and action = 'create'`,
    );
    expect(audit.rows[0]!.n).toBe(9_900);
    const events = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from outbox_events where event_type = 'core.record.changed' and payload->>'entity' = ${SITE_VISIT}`,
    );
    expect(events.rows[0]!.n).toBe(9_900);

    expect(rows[0]).toEqual([
      'Row',
      'Visitor',
      'Phone',
      'Date',
      'Paid by',
      'Cheque no.',
      'Budget',
      'Host',
      'Error',
    ]);
    expect(rows).toHaveLength(101);
    expect(rows[1]![0]).toBe('2'); // row 2 of the file = the first data row (i = 0)
    expect(rows[1]![8]).toMatch(/^Phone: /);
    expect(rows[2]![8]).toMatch(/^Date: /);
    expect(rows[3]![8]).toMatch(/^Cheque no\.: /);
    expect(rows[4]![8]).toBe('Host: "E-404" not found');
  }, 300_000);
});

describe('XLSX, duplicates, permissions', () => {
  it('imports an Excel file; a duplicate fails only its own row', async () => {
    // Employees run server rules on save (P7-01), so they aren't imported from a file; cost
    // parties (a unique code) carry the duplicate check and a site visit the Excel date cell.
    expect(
      (
        await admin.post('/e/core_admin.party', {
          code: 'C-001',
          name: 'Mirpur Traders',
          party_type: 'customer',
        })
      ).status,
    ).toBe(201);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Parties');
    ws.addRow(['Code', 'Name', 'Type']);
    ws.addRow(['C-101', 'Uttara Traders', 'customer']);
    ws.addRow(['C-001', 'Mirpur again', 'customer']); // the code exists already
    ws.addRow(['S-102', 'Chattogram Steel', 'supplier']);
    const fileId = await stored(
      world.adminId,
      'parties.xlsx',
      XLSX,
      Buffer.from(await wb.xlsx.writeBuffer()),
    );
    const preview = await admin.post('/e/core_admin.party/import/preview', { fileId });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const suggested = (preview.body as { suggested: Record<string, string | null> }).suggested;
    expect(suggested['Name']).toBe('name');
    const res = await admin.post('/e/core_admin.party/import', {
      fileId,
      mapping: { Code: 'code', Name: 'name', Type: 'party_type' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const job = await runJob((res.body as { jobId: string }).jobId);
    const rows = await errorRows(job.resultFileId!);
    expect(job.result, JSON.stringify(rows)).toEqual({ total: 3, imported: 2, failed: 1 });
    expect(rows[1]).toEqual([
      '3',
      'C-001',
      'Mirpur again',
      'customer',
      'Another record already has this value',
    ]);
    const supplier = await world.owner.db.execute<{ party_type: string }>(
      sql`select party_type from parties where code = 'S-102'`,
    );
    expect(supplier.rows[0]).toEqual({ party_type: 'supplier' });

    // An Excel date cell becomes the business date.
    const wb2 = new ExcelJS.Workbook();
    const ws2 = wb2.addWorksheet('Visits');
    ws2.addRow(['Visitor', 'Visited on']);
    ws2.addRow(['Excel Visitor', new Date(Date.UTC(2026, 2, 1))]);
    const file2 = await stored(
      world.adminId,
      'visits.xlsx',
      XLSX,
      Buffer.from(await wb2.xlsx.writeBuffer()),
    );
    const res2 = await admin.post(`/e/${SITE_VISIT}/import`, {
      fileId: file2,
      mapping: { Visitor: 'visitor', 'Visited on': 'visited_on' },
    });
    expect(res2.status, JSON.stringify(res2.body)).toBe(202);
    const job2 = await runJob((res2.body as { jobId: string }).jobId);
    expect(job2.result).toEqual({ total: 1, imported: 1, failed: 0 });
    const visit = await world.owner.db.execute<{ visited_on: string }>(
      sql`select visited_on::text from x_site_visit where visitor = 'Excel Visitor'`,
    );
    expect(visit.rows[0]).toEqual({ visited_on: '2026-03-01' });
  });

  it('needs import and create permissions, and the user’s own upload', async () => {
    const fileId = await stored(world.adminId, 'a.csv', CSV, Buffer.from('Visitor\nA\n'));
    expectError(await salma.post(`/e/${SITE_VISIT}/import/preview`, { fileId }), 403, 'FORBIDDEN');
    const other = await stored(world.salesId, 'b.csv', CSV, Buffer.from('Visitor\nA\n'));
    expectError(
      await admin.post(`/e/${SITE_VISIT}/import/preview`, { fileId: other }),
      404,
      'NOT_FOUND',
    );
  });

  it('refuses files that are not CSV or XLSX, and empty files', async () => {
    const pdf = await stored(world.adminId, 'a.pdf', 'application/pdf', Buffer.from('%PDF-1.4'));
    expectError(
      await admin.post(`/e/${SITE_VISIT}/import/preview`, { fileId: pdf }),
      400,
      'VALIDATION_FAILED',
    );
    const empty = await stored(
      world.adminId,
      'e.csv',
      CSV,
      Buffer.from(String.fromCharCode(10, 10)),
    );
    expectError(
      await admin.post(`/e/${SITE_VISIT}/import/preview`, { fileId: empty }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('requires a column for every required field', async () => {
    const fileId = await stored(world.adminId, 'p.csv', CSV, Buffer.from('Phone\n01711000001\n'));
    const res = await admin.post(`/e/${SITE_VISIT}/import`, {
      fileId,
      mapping: { Phone: 'phone' },
    });
    expectError(res, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).toContain('Visitor');
  });
});
