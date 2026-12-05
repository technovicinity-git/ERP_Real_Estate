// Print engine end to end (P2-14 AC): a money receipt template on a custom entity — HTML preview
// with the user's field access, a PDF through the worker job (Chromium, Bangla font embedded),
// cached per record version; permissions.
import { tmpdir } from 'node:os';
import path from 'node:path';

import { LocalStorageDriver } from '@nexus/core-files';
import { PdfRenderer } from '@nexus/core-print/pdf';
import { files, printRenders } from '@nexus/db';
import { printJobHandler } from '@nexus/engine';
import { eq, sql } from 'drizzle-orm';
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
import { install, SITE_VISIT, testPackage } from '../support/metadata.js';

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
let visitId: string;
const pdf = new PdfRenderer();
const storage = new LocalStorageDriver(path.join(tmpdir(), `nexus-print-${Date.now()}`));

const receiptTemplate = {
  op: 'putPrintTemplate' as const,
  template: {
    key: 'site_visit.receipt',
    entity: SITE_VISIT,
    label: { en: 'Visit receipt', bn: 'ভিজিট রসিদ' },
    paper: 'A5' as const,
    orientation: 'landscape' as const,
    locale: 'bn' as const,
    html: '<h1>{{t "title"}}</h1><p>{{visitor}} · {{phone}}</p><p class="amount">{{money budget}}</p><p>{{amountInWords budget}}</p>{{#each lines}}<p>{{item}}: {{money amount}}</p>{{/each}}<p>{{company.name}}</p>',
    footer: '<span>{{company.code}}</span>',
  },
};
const titleBn = {
  op: 'putTranslation' as const,
  translation: { locale: 'bn' as const, key: 'site_visit.receipt.title', text: 'সাইট ভিজিট রসিদ' },
};

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  await install(world, testPackage(1, [receiptTemplate, titleBn]));
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.31';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  const created = await admin.post(`/e/${SITE_VISIT}`, {
    visitor: 'আবদুর রহমান',
    phone: '01711000001',
    budget: '125000.50',
    lines: [{ item: 'পরিবহন', amount: '1500.00' }],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  visitId = (created.body as { data: { id: string } }).data.id;
});

afterAll(async () => {
  await pdf.close();
  await world?.close();
});

describe('templates and preview', () => {
  it('lists the templates the user may print', async () => {
    const res = await admin.get(`/print/templates?entity=${SITE_VISIT}`);
    expect(res.body).toEqual({
      items: [
        {
          key: 'site_visit.receipt',
          label: { en: 'Visit receipt', bn: 'ভিজিট রসিদ' },
          paper: 'A5',
          locale: 'bn',
        },
      ],
    });
    expect((await salma.get(`/print/templates?entity=${SITE_VISIT}`)).body).toEqual({ items: [] });
  });

  it('previews as safe HTML in the template’s language', async () => {
    const res = await admin.get(`/print/site_visit.receipt/${SITE_VISIT}/${visitId}/preview`);
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toMatch(/^sandbox;/);
    const html = res.text;
    expect(html).toContain('সাইট ভিজিট রসিদ');
    expect(html).toContain('৳১,২৫,০০০.৫০');
    expect(html).toContain('এক লক্ষ পঁচিশ হাজার টাকা পঞ্চাশ পয়সা মাত্র');
    expect(html).toContain('পরিবহন: ৳১,৫০০.০০');
    expect(html).toContain('Demo Developers Ltd.');
  });
});

describe('PDF job', () => {
  it('queues a job; the worker renders the PDF; the next request of the same version is cached', async () => {
    const asked = await admin.post('/print', {
      template: 'site_visit.receipt',
      entity: SITE_VISIT,
      recordId: visitId,
    });
    expect(asked.status).toBe(202);
    const { jobId } = asked.body as { jobId: string };
    expect((await admin.get(`/jobs/${jobId}`)).body).toMatchObject({
      job: { status: 'queued', kind: 'print' },
    });
    // Someone else's job doesn't exist for them.
    expectError(await salma.get(`/jobs/${jobId}`), 404, 'NOT_FOUND');

    await printJobHandler({ db: world.app.db, metadata: built.metadata, storage, pdf })(
      { jobId },
      { tenantId: world.tenantId },
    );
    const job = (await admin.get(`/jobs/${jobId}`)).body as {
      job: { status: string; resultFileId: string; error: string | null };
    };
    expect(job.job.error).toBeNull();
    expect(job.job.status).toBe('done');
    const [file] = await world.owner.db
      .select()
      .from(files)
      .where(eq(files.id, job.job.resultFileId));
    expect(file).toMatchObject({ mime: 'application/pdf', scanStatus: 'clean' });
    const stream = await storage.get(file!.storageKey);
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(Buffer.from(c as Uint8Array));
    const bytes = Buffer.concat(chunks).toString('latin1');
    expect(bytes.startsWith('%PDF-')).toBe(true);
    expect(bytes).toMatch(/\/FontName \/[A-Z]{6}\+NotoSansBengali/);

    const again = await admin.post('/print', {
      template: 'site_visit.receipt',
      entity: SITE_VISIT,
      recordId: visitId,
    });
    expect(again.body).toEqual({ status: 'done', jobId: null, fileId: job.job.resultFileId });
    expect(await world.owner.db.select().from(printRenders)).toHaveLength(1);
  }, 60_000);

  it('a changed record prints anew (its version is part of the cache key)', async () => {
    const current = (await admin.get(`/e/${SITE_VISIT}/${visitId}`)).body as {
      data: { version: number };
    };
    await admin.patch(`/e/${SITE_VISIT}/${visitId}`, {
      version: current.data.version,
      budget: '130000.00',
    });
    const res = await admin.post('/print', {
      template: 'site_visit.receipt',
      entity: SITE_VISIT,
      recordId: visitId,
    });
    expect(res.status).toBe(202);
  });

  it('needs print.<template>', async () => {
    const role = await admin.post('/admin/roles', {
      key: `reader_${Date.now()}`,
      name: { en: 'Reader' },
    });
    const id = (role.body as { id: string }).id;
    await admin.put(`/admin/roles/${id}/permissions`, {
      grants: [{ key: 'x.site_visit.read', scope: 'all' }],
    });
    await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: id, companyId: null });
    expect(
      ((await salma.get(`/print/templates?entity=${SITE_VISIT}`)).body as { items: unknown[] })
        .items,
    ).toEqual([]);
    expectError(
      await salma.post('/print', {
        template: 'site_visit.receipt',
        entity: SITE_VISIT,
        recordId: visitId,
      }),
      403,
      'FORBIDDEN',
    );
  });
});
