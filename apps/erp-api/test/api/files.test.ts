// AC (P1-08): upload limits, and the permission check on download — plus attachments with
// revisions, signed links (tampered / expired), antivirus outcomes and the orphan purge.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { AttachmentsResponseSchema, FileResponseSchema } from '@nexus/contracts';
import {
  FileLinkSigner,
  LocalStorageDriver,
  NoScanner,
  purgeOrphanFiles,
  type Scanner,
} from '@nexus/core-files';
import { attachments, auditLog, files, roles, userRoles, users } from '@nexus/db';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { CounterStore } from '../../src/auth/counters.js';
import { FilesService } from '../../src/files/files-service.js';
import { createRecordAccess } from '../../src/files/record-access.js';
import { expectError } from '../support/app.js';
import {
  ADMIN,
  AUTH_CONFIG,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

let world: AuthWorld;
let root: string;
const MAX = 4096;
const PDF = Buffer.from('%PDF-1.7\n% test document\n');

/** What the next upload's scan says (null = no scanner configured). */
let scanAs: 'clean' | 'infected' | 'error' | null = null;
let requireScan = false;
const scanner = (): Scanner =>
  scanAs === null
    ? new NoScanner()
    : {
        enabled: true,
        scan: (content) => {
          content.resume();
          return Promise.resolve(
            scanAs === 'infected'
              ? { status: 'infected', signature: 'Eicar-Test-Signature' }
              : scanAs === 'error'
                ? { status: 'error', message: 'down' }
                : { status: 'clean' },
          );
        },
      };

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
  root = mkdtempSync(path.join(tmpdir(), 'nexus-files-api-'));
});

afterAll(async () => {
  await world?.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(async () => {
  scanAs = null;
  requireScan = false;
  const custom = world.owner.db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.isSystem, false));
  await world.owner.db.delete(userRoles).where(inArray(userRoles.roleId, custom));
  await world.owner.db.delete(roles).where(eq(roles.isSystem, false));
});

function makeService(deps: { counters: CounterStore }) {
  return new FilesService({
    db: world.app.db,
    driver: new LocalStorageDriver(root),
    scanner: scanner(),
    signer: new FileLinkSigner(AUTH_CONFIG.secretKey),
    records: createRecordAccess(),
    counters: deps.counters,
    maxBytes: MAX,
    requireScan,
    tenant: () => Promise.resolve(world.tenantId),
    now: () => world.clock.now,
  });
}

async function browsers() {
  let service!: FilesService;
  const { app } = await buildAuthApp(world, {
    files: (deps) => (service = makeService(deps)),
  });
  const admin = new Browser(app);
  admin.ip = '203.0.113.7';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const salma = new Browser(app);
  salma.ip = '203.0.113.8';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  return { app, admin, salma, service };
}

async function upload(b: Browser, data = PDF, type = 'application/pdf', name = 'deed.pdf') {
  return b.upload(`/files?name=${encodeURIComponent(name)}`, data, type);
}

async function uploaded(b: Browser) {
  const res = await upload(b);
  expect(res.status).toBe(201);
  return FileResponseSchema.parse(res.body).file;
}

/** Gives Salma a role with these grants (through the admin API). */
async function grantSalma(admin: Browser, grants: { key: string; scope: string }[]) {
  const created = await admin.post('/admin/roles', {
    key: `files_${Date.now()}`,
    name: { en: 'Files' },
  });
  const id = (created.body as { id: string }).id;
  expect((await admin.put(`/admin/roles/${id}/permissions`, { grants })).status).toBe(200);
  expect(
    (await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: id, companyId: null }))
      .status,
  ).toBe(200);
}

const partFiles = () =>
  (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.part'));

/** A link's path below /api/v1 (the browser helpers add the prefix). */
const api = (url: string) => url.replace(/^\/api\/v1/, '');

async function download(b: Browser, url: string) {
  return b.download(url.replace(/^\/api\/v1/, ''));
}

describe('AC: upload limits', () => {
  it('stores an allowed file: metadata, bytes, audit', async () => {
    const { admin } = await browsers();
    const file = await uploaded(admin);
    expect(file).toMatchObject({
      name: 'deed.pdf',
      mime: 'application/pdf',
      size: PDF.length,
      scanStatus: 'unscanned',
      uploadedBy: world.adminId,
    });
    const [audit] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'file'), eq(auditLog.recordId, file.id)));
    expect(audit).toMatchObject({ action: 'create', userId: world.adminId });
  });

  it('too large: refused by the declared size, and while streaming — nothing left behind', async () => {
    const { admin, service } = await browsers();
    const big = Buffer.concat([PDF, Buffer.alloc(MAX, 0x20)]);
    const res = await upload(admin, big);
    expect(expectError(res, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe('too_big');
    // A client that hides the size: stopped while streaming.
    const before = (await world.owner.db.select().from(files)).length;
    await expect(
      service.upload(
        {
          tenantId: world.tenantId,
          userId: world.adminId,
          companyId: world.companyId,
          access: {} as never,
          meta: { ip: null, userAgent: null, requestId: 'r' },
        },
        {
          body: Readable.from([PDF, Buffer.alloc(MAX)]),
          name: 'x.pdf',
          mime: 'application/pdf',
          contentLength: null,
        },
      ),
    ).rejects.toMatchObject({ details: [expect.objectContaining({ code: 'too_big' })] });
    expect((await world.owner.db.select().from(files)).length).toBe(before);
    expect(partFiles()).toEqual([]);
  });

  it.each([
    ['an executable named .pdf', Buffer.from('MZ\x90\x00\x03'), 'application/pdf', 'type_mismatch'],
    ['HTML', Buffer.from('<html></html>'), 'text/html', 'type_not_allowed'],
    [
      'HTML posing as text',
      Buffer.from('<!doctype html><script>x</script>'),
      'text/plain',
      'type_mismatch',
    ],
    ['an empty file', Buffer.alloc(0), 'application/pdf', 'empty'],
  ])('refuses %s', async (_what, data, type, code) => {
    const { admin } = await browsers();
    const res = await upload(admin, data, type);
    expect(expectError(res, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe(code);
  });

  it('keeps only a safe name; needs core.file.upload', async () => {
    const { admin, salma } = await browsers();
    const res = await upload(admin, PDF, 'application/pdf', '../../etc/দলিল.pdf');
    expect(FileResponseSchema.parse(res.body).file.name).toBe('দলিল.pdf');
    expectError(await upload(salma), 403, 'FORBIDDEN');
  });
});

describe('AC: permission check on download', () => {
  it('the uploader gets a signed link; the content comes with safe headers and is audited', async () => {
    const { app, admin } = await browsers();
    const file = await uploaded(admin);
    const link = await admin.post(`/files/${file.id}/link`, { disposition: 'inline' });
    expect(link.status).toBe(200);
    const { url } = link.body as { url: string };
    // The signed URL is the credential: a browser without the session cookie can use it.
    const anonymous = new Browser(app);
    const content = await download(anonymous, url);
    expect(content.status).toBe(200);
    expect((content.body as Buffer).equals(PDF)).toBe(true);
    expect(content.headers['content-type']).toBe('application/pdf');
    expect(content.headers['content-disposition']).toContain('inline; filename="deed.pdf"');
    expect(content.headers['x-content-type-options']).toBe('nosniff');
    expect(content.headers['content-security-policy']).toContain('sandbox');
    expect(content.headers['cache-control']).toBe('private, no-store');
    const downloads = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'export'), eq(auditLog.recordId, file.id)));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ userId: world.adminId, entity: 'file' });
  });

  it('nobody else sees an unattached upload (404, not 403)', async () => {
    const { admin, salma } = await browsers();
    const file = await uploaded(admin);
    expectError(await salma.get(`/files/${file.id}`), 404, 'NOT_FOUND');
    expectError(await salma.post(`/files/${file.id}/link`, {}), 404, 'NOT_FOUND');
  });

  it('once attached, only people who may read the record can download', async () => {
    const { admin, salma } = await browsers();
    const onSalma = await uploaded(admin);
    const onAdmin = await uploaded(admin);
    for (const [file, record] of [
      [onSalma, world.salesId],
      [onAdmin, world.adminId],
    ] as const) {
      const res = await admin.post(`/e/core.user/${record}/attachments`, { fileId: file.id });
      expect(res.status).toBe(201);
    }
    // No core.user.read yet: nothing.
    expectError(await salma.post(`/files/${onSalma.id}/link`, {}), 404, 'NOT_FOUND');
    // core.user.read with scope "own": her own user record only.
    await grantSalma(admin, [{ key: 'core.user.read', scope: 'own' }]);
    const link = await salma.post(`/files/${onSalma.id}/link`, {});
    expect(link.status).toBe(200);
    const res = await download(salma, (link.body as { url: string }).url);
    expect(res.status).toBe(200);
    expectError(await salma.post(`/files/${onAdmin.id}/link`, {}), 404, 'NOT_FOUND');
    expectError(await salma.get(`/e/core.user/${world.adminId}/attachments`), 404, 'NOT_FOUND');
  });

  it('a tampered or expired link is refused', async () => {
    const { admin } = await browsers();
    const file = await uploaded(admin);
    const { url } = (await admin.post(`/files/${file.id}/link`, {})).body as { url: string };
    expectError(
      await admin.get(api(url.replace(/sig=[^&]+/, 'sig=AAAAAAAAAAAAAAAAAAAAAAAA'))),
      403,
      'FORBIDDEN',
    );
    expectError(await admin.get(api(url.replace('d=attachment', 'd=inline'))), 403, 'FORBIDDEN');
    world.clock.advanceMinutes(6);
    try {
      expectError(await admin.get(api(url)), 403, 'FORBIDDEN');
    } finally {
      world.clock.advanceMinutes(-6);
    }
  });
});

describe('attachments', () => {
  it('attach needs write access to the record; unknown entities don’t exist', async () => {
    const { admin, salma } = await browsers();
    await grantSalma(admin, [
      { key: 'core.file.upload', scope: 'all' },
      { key: 'core.user.read', scope: 'own' },
    ]);
    const file = await uploaded(salma);
    expectError(
      await salma.post(`/e/core.user/${world.salesId}/attachments`, { fileId: file.id }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await admin.post('/e/re.unit/U-1/attachments', { fileId: file.id }),
      404,
      'NOT_FOUND',
    );
  });

  it('revisions: a new one supersedes the old (history kept); one successor only; detach is locked', async () => {
    const { admin } = await browsers();
    const v1 = await uploaded(admin);
    const v2 = await uploaded(admin);
    const v2b = await uploaded(admin);
    const base = `/e/core.user/${world.salesId}/attachments`;
    const first = (await admin.post(base, { fileId: v1.id, category: 'nid', note: 'Front side' }))
      .body as { id: string };
    const second = await admin.post(base, {
      fileId: v2.id,
      supersedesId: first.id,
      revisionNote: 'Clearer scan',
    });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({
      revision: 2,
      category: 'nid',
      revisionNote: 'Clearer scan',
    });
    const list = AttachmentsResponseSchema.parse((await admin.get(base)).body).items;
    const group = list.find((g) => g.current.id === (second.body as { id: string }).id)!;
    expect(group.history.map((h) => h.id)).toEqual([first.id]);
    expect(group.current.createdBy).toEqual({
      id: world.adminId,
      fullName: 'System Administrator',
    });
    // A second live successor of the same revision: refused.
    expectError(
      await admin.post(base, { fileId: v2b.id, supersedesId: first.id }),
      409,
      'DUPLICATE',
    );
    // Detach with a stale version, then the right one.
    const current = group.current;
    expectError(
      await admin.delete(`${base}/${current.id}?version=${current.version + 1}`),
      409,
      'VERSION_CONFLICT',
    );
    expect((await admin.delete(`${base}/${current.id}?version=${current.version}`)).status).toBe(
      204,
    );
    const after = AttachmentsResponseSchema.parse((await admin.get(base)).body).items;
    expect(after.some((g) => g.current.id === current.id)).toBe(false);
  });
});

describe('antivirus', () => {
  it('an infected upload is refused, not stored, and audited', async () => {
    scanAs = 'infected';
    const { admin } = await browsers();
    const before = (await world.owner.db.select().from(files)).length;
    const res = await upload(admin);
    const error = expectError(res, 422, 'BUSINESS_RULE');
    expect(error.rule).toBe('infected');
    expect((await world.owner.db.select().from(files)).length).toBe(before);
    const rejected = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'file'), eq(auditLog.action, 'create')));
    expect(
      rejected.some((r) => (r.after as { rejected?: string } | null)?.rejected === 'infected'),
    ).toBe(true);
  });

  it('a clean scan is recorded; with requireScan and no scanner uploads stop', async () => {
    scanAs = 'clean';
    const clean = await browsers();
    expect((await uploaded(clean.admin)).scanStatus).toBe('clean');
    scanAs = null;
    requireScan = true;
    const strict = await browsers();
    const res = await upload(strict.admin);
    expect(expectError(res, 409, 'INVALID_STATE').details?.[0]?.code).toBe('scanner_unavailable');
  });
});

describe('orphan purge', () => {
  it('removes files never attached after a day; keeps attached ones', async () => {
    const { admin } = await browsers();
    const orphan = await uploaded(admin);
    const kept = await uploaded(admin);
    await admin.post(`/e/core.user/${world.salesId}/attachments`, { fileId: kept.id });
    const driver = new LocalStorageDriver(root);
    const later = new Date(world.clock.now.getTime() + 25 * 3600_000);
    const { purged } = await purgeOrphanFiles(world.app.db, world.tenantId, driver, later);
    expect(purged).toBeGreaterThanOrEqual(1);
    const rows = await world.owner.db
      .select()
      .from(files)
      .where(inArray(files.id, [orphan.id, kept.id]));
    expect(rows.find((r) => r.id === orphan.id)?.deletedAt).toEqual(later);
    expect(rows.find((r) => r.id === kept.id)?.deletedAt).toBeNull();
    expect(await driver.exists(rows.find((r) => r.id === orphan.id)!.storageKey)).toBe(false);
    expect(await driver.exists(rows.find((r) => r.id === kept.id)!.storageKey)).toBe(true);
    expectError(await admin.get(`/files/${orphan.id}`), 404, 'NOT_FOUND');
    const links = await world.owner.db
      .select()
      .from(attachments)
      .where(eq(attachments.fileId, kept.id));
    expect(links).toHaveLength(1);
  });
});
