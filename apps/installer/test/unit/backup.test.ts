import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { listBackups } from '../../src/backup.js';
import { CHUNK, newBackupKey, OpenStream, sealedSize, sealFile } from '../../src/backup-crypto.js';
import { run } from '../../src/cli.js';
import { backupChecks } from '../../src/inspect.js';
import { install, type InstallOptions } from '../../src/install.js';
import { type Layout, layout, readEnv } from '../../src/layout.js';
import {
  fetchBackup,
  listRemote,
  offsiteOf,
  pruneRemote,
  uploadBackup,
} from '../../src/offsite.js';
import { _isoWeek, DEFAULT_RETENTION, toKeep } from '../../src/retention.js';
import { S3Client, signV4 } from '../../src/s3.js';
import { readBackupStatus, runScheduled } from '../../src/schedule.js';
import {
  FakeRunner,
  type FakeRunner as FR,
  type Handler,
  healthyDocker,
  SilentOutput,
} from './fake.js';
import { type FakeS3, startFakeS3 } from './fake-s3.js';

let dir: string;
let l: Layout;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'nexus-backup-'));
  l = layout(path.join(dir, 'nexus'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function open(key: string, sealed: Buffer): Promise<Buffer> {
  const out: Buffer[] = [];
  // Odd-sized pieces: the stream must not depend on how the bytes arrive.
  const pieces = [];
  for (let i = 0; i < sealed.length; i += 7777) pieces.push(sealed.subarray(i, i + 7777));
  for await (const c of Readable.from(pieces).pipe(new OpenStream(key))) out.push(c as Buffer);
  return Buffer.concat(out);
}

function sealBuffer(key: string, data: Buffer): Buffer {
  const f = path.join(dir, `plain-${Math.random()}`);
  writeFileSync(f, data);
  const s = sealFile(key, f, data.length);
  expect(s.size).toBe(sealedSize(data.length));
  return s.piece(0, s.total);
}

describe('offsite encryption (P9-07)', () => {
  it('round-trips empty, small, chunk-sized and multi-chunk files', async () => {
    const key = newBackupKey();
    for (const size of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 3 * CHUNK + 123]) {
      const data = randomBytes(size);
      const sealed = sealBuffer(key, data);
      expect(sealed.length).toBe(sealedSize(size));
      expect((await open(key, sealed)).equals(data), `size ${size}`).toBe(true);
    }
  });

  it('pieces join to the whole file, so parts can be uploaded as they are made', async () => {
    const key = newBackupKey();
    const data = randomBytes(5 * CHUNK + 10);
    const f = path.join(dir, 'p');
    writeFileSync(f, data);
    const s = sealFile(key, f, data.length);
    const joined = Buffer.concat([s.piece(0, 2), s.piece(2, 5), s.piece(5, 99)]);
    expect(joined.length).toBe(s.size);
    expect((await open(key, joined)).equals(data)).toBe(true);
  });

  it('refuses a wrong key, a changed byte and a copy cut at a chunk boundary', async () => {
    const key = newBackupKey();
    const data = randomBytes(3 * CHUNK);
    const sealed = sealBuffer(key, data);
    await expect(open(newBackupKey(), sealed)).rejects.toThrow(/wrong backup key/);
    const changed = Buffer.from(sealed);
    changed[changed.length - 100]! ^= 1;
    await expect(open(key, changed)).rejects.toThrow(/damaged/);
    const cut = sealed.subarray(0, sealed.length - (CHUNK + 16));
    await expect(open(key, cut)).rejects.toThrow(/damaged or incomplete/);
    await expect(open(key, Buffer.from('plain text, not a backup'))).rejects.toThrow(
      /Not a Nexus backup/,
    );
  });
});

describe('SigV4 (AWS documented examples)', () => {
  const creds = {
    accessKey: 'AKIAIOSFODNN7EXAMPLE',
    secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    date: new Date('2013-05-24T00:00:00Z'),
  };
  const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  it('GET object with a Range header', () => {
    const h = signV4({
      ...creds,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { Range: 'bytes=0-9' },
      payloadHash: EMPTY,
    });
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('GET bucket (list objects) with query parameters', () => {
    const h = signV4({
      ...creds,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
      headers: {},
      payloadHash: EMPTY,
    });
    expect(h.authorization).toContain(
      'Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
    );
  });
});

describe('retention (P9-07)', () => {
  it('ISO weeks', () => {
    expect(_isoWeek('2026-12-13')).toBe('2026-W50');
    expect(_isoWeek('2027-01-01')).toBe('2026-W53');
    expect(_isoWeek('2024-12-30')).toBe('2025-W01');
  });

  it('keeps 14 daily, 8 weekly and 12 monthly nightly backups, 3 pre-update and every manual one', () => {
    const items = [];
    // One nightly backup a day at 03:00 Dhaka, for 400 days up to Sunday 2026-12-13.
    for (let i = 0; i < 400; i++) {
      const day = new Date(Date.UTC(2026, 11, 13 - i) - 3 * 3_600_000);
      items.push({ id: `s${i}`, createdAt: day.toISOString(), label: 'scheduled' });
    }
    for (let i = 0; i < 5; i++)
      items.push({
        id: `u${i}`,
        createdAt: new Date(Date.UTC(2026, 10, 20 - i)).toISOString(),
        label: `pre-update-1.${i}`,
      });
    items.push({ id: 'm-old', createdAt: '2024-01-01T00:00:00.000Z', label: null });
    const keep = toKeep(items, DEFAULT_RETENTION);
    const nightly = [...keep].filter((id) => id.startsWith('s'));
    // 14 days (Nov 30–Dec 13) + 6 more Sundays (Oct 25–Nov 29) + 10 more month ends (Jan–Oct 31).
    expect(nightly).toHaveLength(30);
    for (let i = 0; i < 14; i++) expect(keep.has(`s${i}`)).toBe(true);
    expect(keep.has('s14')).toBe(true); // Sunday Nov 29: weekly
    expect(keep.has('s15')).toBe(false);
    expect(keep.has('s43')).toBe(true); // Oct 31: monthly
    expect(keep.has('s316')).toBe(true); // 2026-01-31: the 12th month
    expect(keep.has('s347')).toBe(false); // 2025-12-31: the 13th month
    expect(['u0', 'u1', 'u2'].every((id) => keep.has(id))).toBe(true);
    expect(keep.has('u3')).toBe(false);
    expect(keep.has('m-old')).toBe(true);
  });

  it('never deletes the newest backup, whatever the policy', () => {
    const keep = toKeep([{ id: 'only', createdAt: '2026-12-13T00:00:00Z', label: 'scheduled' }], {
      daily: 0,
      weekly: 0,
      monthly: 0,
      preUpdate: 0,
    });
    expect(keep.has('only')).toBe(true);
  });
});

// ---------------------------------------------------------------- the nightly run

const devOptions = (): InstallOptions => ({
  mode: 'development',
  domain: 'localhost',
  email: 'admin@example.com',
  version: '1.0.0',
  controlPlaneUrl: 'http://localhost:4100',
  imagesTag: 'local',
  tenantCode: 'main',
  companyCode: 'ACME',
  companyName: 'Acme',
  adminUsername: 'admin',
  adminFullName: 'Administrator',
  httpPort: 8080,
  httpsPort: 8443,
  skipChecks: false,
  installDocker: false,
  timer: false,
  project: 'nexus',
});

const TOC = [
  ';',
  '; Archive created at 2026-12-13',
  '3201; 1259 16390 TABLE public tenants nexus',
  '3202; 1259 16391 TABLE public users nexus',
  '3203; 1259 16392 TABLE drizzle __migrations_core nexus',
  '3204; 0 16390 TABLE DATA public tenants nexus',
  '3205; 0 16400 TABLE ATTACH public audit_log_2026_12 nexus',
].join('\n');

/** Docker answers of a healthy stack whose backups restore: 3 tables, 1 tenant, 1 journal. */
const restorable =
  (counts = '3|1|1'): Handler =>
  (c) => {
    if (c.line.includes('pg_restore --list')) return { stdout: TOC };
    if (c.line.includes('psql') && c.line.includes('nexus_restore_test'))
      return { stdout: `${counts}\n` };
    return healthyDocker(c);
  };

async function installed(): Promise<FR> {
  const runner = new FakeRunner(healthyDocker);
  await install(
    { layout: l, runner, out: new SilentOutput(), checks: () => Promise.resolve([]) },
    devOptions(),
  );
  runner.calls = [];
  return runner;
}

const at = (iso: string) => () => new Date(iso);

describe('nexus backup scheduled (P9-07)', () => {
  it('backs up, runs the first restore test into a scratch database and writes the status for the agent', async () => {
    const runner = await installed();
    runner.on(restorable());
    const r = await runScheduled({
      layout: l,
      runner,
      out: new SilentOutput(),
      now: at('2026-12-13T20:05:00Z'),
      freeBytes: () => 1e12,
    });
    expect(r).toMatchObject({ ok: true, offsite: 'off', restoreTest: 'passed' });
    expect(listBackups(l)[0]).toMatchObject({ id: r.backupId, label: 'scheduled' });
    const create = runner.index('createdb', '-T template0', 'nexus_restore_test');
    const restore = runner.index('pg_restore', '-d nexus_restore_test', '--exit-on-error');
    expect(create).toBeGreaterThan(runner.index('pg_dump'));
    expect(restore).toBeGreaterThan(create);
    expect(runner.calls[restore]!.options.inputFile).toMatch(/scheduled[\\/]db\.dump$/);
    expect(runner.has('tar -tzf -')).toBe(true);
    expect(
      runner.calls.filter(
        (c) => c.line.includes('dropdb') && c.line.includes('nexus_restore_test'),
      ),
    ).toHaveLength(2);
    expect(runner.calls.some((c) => c.line.includes('dropdb') && c.line.endsWith(' nexus'))).toBe(
      false,
    );
    const status = readBackupStatus(l);
    expect(status).toMatchObject({
      lastBackup: { id: r.backupId, ok: true },
      lastSuccessAt: '2026-12-13T20:05:00.000Z',
      offsite: null,
      restoreTest: { id: r.backupId, ok: true },
    });
    expect(readFileSync(path.join(l.status, 'backup.json'), 'utf8')).not.toMatch(/PASSWORD|SECRET/);

    // Next night: no restore test (weekly).
    runner.calls = [];
    const next = await runScheduled({
      layout: l,
      runner,
      out: new SilentOutput(),
      now: at('2026-12-14T20:05:00Z'),
      freeBytes: () => 1e12,
    });
    expect(next.restoreTest).toBe('not due');
    expect(runner.has('nexus_restore_test')).toBe(false);
  });

  it('a restore that does not match the archive fails the night (exit 1) and the status says so', async () => {
    const runner = await installed();
    runner.on(restorable('2|1|1'));
    const printed: string[] = [];
    const code = await run(['backup', 'scheduled', '--dir', l.dir], {
      runner,
      out: new SilentOutput(),
      print: (t) => printed.push(t),
    });
    expect(code).toBe(1);
    const s = readBackupStatus(l);
    expect(s.lastBackup?.ok).toBe(true);
    expect(s.restoreTest).toMatchObject({ ok: false });
    expect(s.restoreTest?.error).toMatch(/2 tables restored, the archive has 3/);
  });

  it('a failed backup keeps the last success time and records the error', async () => {
    const runner = await installed();
    runner.on(restorable());
    await runScheduled({
      layout: l,
      runner,
      out: new SilentOutput(),
      now: at('2026-12-13T20:05:00Z'),
      freeBytes: () => 1e12,
    });
    runner.on((c) =>
      c.line.includes('pg_dump') ? { code: 1, stderr: 'could not connect' } : restorable()(c),
    );
    await expect(
      runScheduled({
        layout: l,
        runner,
        out: new SilentOutput(),
        now: at('2026-12-14T20:05:00Z'),
        freeBytes: () => 1e12,
      }),
    ).rejects.toThrow(/could not connect/);
    const s = readBackupStatus(l);
    expect(s.lastBackup).toMatchObject({ ok: false, at: '2026-12-14T20:05:00.000Z' });
    expect(s.lastSuccessAt).toBe('2026-12-13T20:05:00.000Z');
    expect(existsSync(l.lock)).toBe(false);
  });

  it('doctor: nightly backup, offsite copy and restore test', async () => {
    const runner = await installed();
    expect(backupChecks(l, new Date(), true)[0]).toMatchObject({
      name: 'Nightly backup',
      status: 'fail',
    });
    runner.on(restorable());
    await runScheduled({
      layout: l,
      runner,
      out: new SilentOutput(),
      now: at('2026-12-13T20:05:00Z'),
      freeBytes: () => 1e12,
    });
    const fresh = backupChecks(l, new Date('2026-12-14T08:00:00Z'), true);
    expect(fresh.map((c) => [c.name, c.status])).toEqual([
      ['Nightly backup', 'ok'],
      ['Offsite copy', 'warn'],
      ['Restore test', 'ok'],
    ]);
    const stale = backupChecks(l, new Date('2026-12-16T08:00:00Z'), true);
    expect(stale[0]?.status).toBe('fail');
    expect(stale[0]?.detail).toContain('timer has stopped');
  });

  it('stops before filling the disk', async () => {
    const runner = await installed();
    runner.on(restorable());
    await expect(
      runScheduled({ layout: l, runner, out: new SilentOutput(), freeBytes: () => 1024 ** 3 }),
    ).rejects.toThrow(/Not enough disk space/);
    expect(runner.has('pg_dump')).toBe(false);
    expect(readBackupStatus(l).lastBackup?.ok).toBe(false);
  });
});

describe('offsite copies (P9-07)', () => {
  let s3: FakeS3;
  beforeAll(async () => {
    s3 = await startFakeS3();
  });
  afterAll(() => s3.close());
  beforeEach(() => s3.objects.clear());

  async function withOffsite(): Promise<FR> {
    const runner = await installed();
    runner.on(restorable());
    const out = new SilentOutput();
    const printed: string[] = [];
    const code = await run(
      [
        'backup',
        'offsite',
        'setup',
        '--dir',
        l.dir,
        '--endpoint',
        s3.url,
        '--bucket',
        'backups',
        '--access-key',
        'AKTEST',
        '--secret-key',
        'secret/key+value-0123456789',
        '--prefix',
        'acme/erp',
      ],
      { runner, out, print: (t) => printed.push(t) },
    );
    expect(code).toBe(0);
    const key = readEnv(l).get('BACKUP_ENCRYPTION_KEY')!;
    expect(printed.join('\n')).toContain(key); // shown once, to be written down
    expect(s3.objects.size).toBe(0); // the probe was deleted
    return runner;
  }

  it('setup refuses a bucket that does not work and saves nothing', async () => {
    const runner = await installed();
    await expect(
      run(
        [
          'backup',
          'offsite',
          'setup',
          '--dir',
          l.dir,
          '--endpoint',
          s3.url,
          '--bucket',
          'nope',
          '--access-key',
          'a',
          '--secret-key',
          'b',
        ],
        {
          runner,
          out: new SilentOutput(),
          print: () => undefined,
        },
      ),
    ).rejects.toThrow(/NoSuchBucket/);
    expect(readEnv(l).get('BACKUP_S3_ENDPOINT')).toBeUndefined();
  });

  it('the nightly backup is uploaded encrypted, meta.json last; fetch on a new server restores it with the key', async () => {
    const runner = await withOffsite();
    const r = await runScheduled({
      layout: l,
      runner,
      out: new SilentOutput(),
      now: at('2026-12-13T20:05:00Z'),
      freeBytes: () => 1e12,
    });
    expect(r.offsite).toBe('uploaded');
    const keys = [...s3.objects.keys()];
    expect(keys.every((k) => k.startsWith(`acme/erp/${r.backupId}/`) && k.endsWith('.nxbk'))).toBe(
      true,
    );
    expect(keys.map((k) => k.split('/').pop()).sort()).toEqual(
      ['db.dump', 'env', 'files.tar.gz', 'installer.json', 'license.tar.gz', 'meta.json'].map(
        (f) => `${f}.nxbk`,
      ),
    );
    const puts = s3.requests.filter((q) => q.startsWith('PUT '));
    expect(puts.at(-1)).toContain('meta.json.nxbk');
    // The bucket only has ciphertext: the .env copy's secrets are not readable there.
    const pg = readEnv(l).get('POSTGRES_PASSWORD')!;
    for (const obj of s3.objects.values()) expect(obj.includes(Buffer.from(pg))).toBe(false);
    expect(readBackupStatus(l).offsite).toMatchObject({ ok: true, id: r.backupId });

    const remote = await listRemote(offsiteOf(readEnv(l))!);
    expect(remote).toEqual([
      expect.objectContaining({ id: r.backupId, complete: true, label: 'scheduled' }),
    ]);

    // A new server: only the bucket details and the backup key.
    const other = layout(path.join(dir, 'new-server'));
    const env = readEnv(l);
    await fetchBackup(other, offsiteOf(env)!, r.backupId!);
    expect(readFileSync(path.join(other.backups, r.backupId!, 'db.dump'))).toEqual(
      readFileSync(path.join(l.backups, r.backupId!, 'db.dump')),
    );
    const wrong = env.clone().set('BACKUP_ENCRYPTION_KEY', newBackupKey());
    await expect(
      fetchBackup(layout(path.join(dir, 'thief')), offsiteOf(wrong)!, r.backupId!),
    ).rejects.toThrow(/wrong backup key/);
    expect(existsSync(path.join(dir, 'thief', 'backups', r.backupId!))).toBe(false);
  });

  it('a failed upload fails the night but keeps the local backup', async () => {
    const runner = await withOffsite();
    await s3.close();
    try {
      const r = await runScheduled({
        layout: l,
        runner,
        out: new SilentOutput(),
        freeBytes: () => 1e12,
      });
      expect(r).toMatchObject({ ok: false, offsite: 'failed' });
      expect(listBackups(l)).toHaveLength(1);
      expect(readBackupStatus(l).offsite?.error).toMatch(/cannot be reached/);
    } finally {
      s3 = await startFakeS3();
    }
  });

  it('remote copies follow the retention policy; incomplete old copies are cleaned up', async () => {
    const runner = await withOffsite();
    const o = offsiteOf(readEnv(l))!;
    for (let d = 0; d < 3; d++)
      await runScheduled({
        layout: l,
        runner,
        out: new SilentOutput(),
        now: at(`2026-12-1${d}T20:05:00Z`),
        freeBytes: () => 1e12,
      });
    s3.objects.set('acme/erp/20261201-000000-scheduled/db.dump.nxbk', Buffer.from('half'));
    const gone = await pruneRemote(
      o,
      { daily: 2, weekly: 0, monthly: 0, preUpdate: 0 },
      new Date('2026-12-13T00:00:00Z'),
    );
    expect(gone.sort()).toEqual(['20261201-000000-scheduled', '20261210-200500-scheduled']);
    expect((await listRemote(o)).map((r) => r.id)).toEqual([
      '20261212-200500-scheduled',
      '20261211-200500-scheduled',
    ]);
  });

  it('multipart upload for large objects (parts in order, aborted on failure)', async () => {
    const client = new S3Client({
      endpoint: s3.url,
      region: 'us-east-1',
      bucket: 'backups',
      accessKey: 'a',
      secretKey: 'b',
      pathStyle: true,
    });
    await client.upload('big/object', 3, (i) => Buffer.from(`part-${i};`));
    expect(s3.objects.get('big/object')?.toString()).toBe('part-0;part-1;part-2;');
    await expect(
      client.upload('big/broken', 3, (i) => {
        if (i === 2) throw new Error('disk read failed');
        return Buffer.from('x');
      }),
    ).rejects.toThrow(/disk read failed/);
    expect(s3.requests.at(-1)).toMatch(/^DELETE big\/broken\?uploadId=/);
    expect(s3.objects.has('big/broken')).toBe(false);
  });

  it('uploads one backup on demand', async () => {
    const runner = await withOffsite();
    await run(['backup', 'now', 'manual', '--dir', l.dir], {
      runner,
      out: new SilentOutput(),
      print: () => undefined,
    });
    const id = listBackups(l)[0]!.id;
    expect(await uploadBackup(l, offsiteOf(readEnv(l))!, id)).toBeGreaterThan(0);
  });
});
