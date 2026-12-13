// Backups of an install (docs/10 §6; P9-05 `nexus backup`, P9-06 pre-update backups): the
// database as a `pg_dump -Fc` archive (checked readable with `pg_restore --list`), the uploaded
// files and the license state as tar archives, and copies of .env and installer.json — all in
// `backups/<id>/` (mode 0700). Streams go straight to disk.
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { RUNTIME_FILES } from './assets.generated.js';
import { APP_SERVICES, type Docker } from './docker.js';
import type { EnvFile } from './env-file.js';
import { InstallerError } from './errors.js';
import { tail } from './exec.js';
import type { Layout } from './layout.js';

export interface BackupMeta {
  id: string;
  label: string | null;
  createdAt: string;
  version: string;
  images: Record<string, string>;
  files: Record<string, { bytes: number; sha256: string }>;
}

/** The PostgreSQL image of the stack also runs tar for the volume archives (no extra pull). */
export const TOOL_IMAGE =
  /image:\s*(postgres:[\w.-]+)/.exec(RUNTIME_FILES['compose.yaml']!)?.[1] ?? 'postgres:16';

const ID = /^\d{8}-\d{6}(?:-[a-z0-9-]{1,40})?$/;

export function backupId(now: Date, label?: string): string {
  const s = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const clean = label
    ?.toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 40);
  return clean ? `${s}-${clean}` : s;
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

export interface BackupContext {
  layout: Layout;
  docker: Docker;
  env: EnvFile;
  version: string;
  now?: () => Date;
}

async function archiveVolume(ctx: BackupContext, volume: string, file: string) {
  await ctx.docker.must(
    `Archiving ${volume}`,
    ctx.docker.docker(
      [
        'run',
        '--rm',
        '-v',
        `${ctx.docker.volume(volume)}:/data:ro`,
        TOOL_IMAGE,
        'tar',
        '-czf',
        '-',
        '-C',
        '/data',
        '.',
      ],
      { outputFile: file },
    ),
  );
}

export async function createBackup(ctx: BackupContext, label?: string): Promise<BackupMeta> {
  const id = backupId((ctx.now ?? (() => new Date()))(), label);
  const dir = path.join(ctx.layout.backups, id);
  mkdirSync(ctx.layout.backups, { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 });
  try {
    const user = ctx.env.require('POSTGRES_USER');
    const db = ctx.env.require('POSTGRES_DB');
    const dump = path.join(dir, 'db.dump');
    await ctx.docker.must(
      'Database backup',
      ctx.docker.exec('postgres', ['pg_dump', '-U', user, '-Fc', db], { outputFile: dump }),
    );
    // The archive must be readable before anything relies on it.
    const list = await ctx.docker.exec('postgres', ['pg_restore', '--list'], { inputFile: dump });
    if (list.code !== 0 || statSync(dump).size === 0)
      throw new InstallerError(`The database backup is not readable:\n${tail(list.stderr)}`);
    await archiveVolume(ctx, 'files', path.join(dir, 'files.tar.gz'));
    await archiveVolume(ctx, 'license', path.join(dir, 'license.tar.gz'));
    copyFileSync(ctx.layout.env, path.join(dir, 'env'));
    chmodSync(path.join(dir, 'env'), 0o600);
    if (existsSync(ctx.layout.state))
      copyFileSync(ctx.layout.state, path.join(dir, 'installer.json'));
    const files: BackupMeta['files'] = {};
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      files[name] = { bytes: statSync(full).size, sha256: await sha256File(full) };
    }
    const images: Record<string, string> = {};
    for (const [k, v] of Object.entries({
      'erp-api': ctx.env.get('NEXUS_IMAGE_ERP_API'),
      'erp-worker': ctx.env.get('NEXUS_IMAGE_ERP_WORKER'),
      'erp-web': ctx.env.get('NEXUS_IMAGE_ERP_WEB'),
      agent: ctx.env.get('NEXUS_IMAGE_AGENT'),
    }))
      if (v) images[k] = v;
    const meta: BackupMeta = {
      id,
      label: label ?? null,
      createdAt: (ctx.now ?? (() => new Date()))().toISOString(),
      version: ctx.version,
      images,
      files,
    };
    writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, {
      mode: 0o600,
    });
    return meta;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export function listBackups(l: Layout): BackupMeta[] {
  if (!existsSync(l.backups)) return [];
  return readdirSync(l.backups)
    .filter((id) => ID.test(id) && existsSync(path.join(l.backups, id, 'meta.json')))
    .map(
      (id) => JSON.parse(readFileSync(path.join(l.backups, id, 'meta.json'), 'utf8')) as BackupMeta,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function backupDir(l: Layout, id: string): string {
  if (!ID.test(id)) throw new InstallerError(`Not a backup id: ${id}`, 'See `nexus backup list`.');
  const dir = path.join(l.backups, id);
  if (!existsSync(path.join(dir, 'meta.json')))
    throw new InstallerError(`Backup ${id} does not exist`, 'See `nexus backup list`.');
  return dir;
}

/** Checks the archives still match what was written (before a restore). */
export async function verifyBackup(l: Layout, id: string): Promise<void> {
  const dir = backupDir(l, id);
  const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')) as BackupMeta;
  for (const [name, info] of Object.entries(meta.files)) {
    const file = path.join(dir, name);
    if (!existsSync(file) || (await sha256File(file)) !== info.sha256)
      throw new InstallerError(`Backup ${id} is damaged: ${name} changed or is missing`);
  }
}

/**
 * Puts the database of a backup back (app services must be stopped): the database is dropped
 * and re-created from the archive, with its owner and privileges.
 */
export async function restoreDatabase(ctx: BackupContext, id: string): Promise<void> {
  const dir = backupDir(ctx.layout, id);
  const user = ctx.env.require('POSTGRES_USER');
  const db = ctx.env.require('POSTGRES_DB');
  await ctx.docker.must(
    'Dropping the current database',
    ctx.docker.exec('postgres', ['dropdb', '-U', user, '--if-exists', '--force', db]),
  );
  await ctx.docker.must(
    'Restoring the database',
    ctx.docker.exec(
      'postgres',
      ['pg_restore', '-U', user, '--create', '--exit-on-error', '-d', 'postgres'],
      { inputFile: path.join(dir, 'db.dump') },
    ),
  );
}

export async function restoreFiles(ctx: BackupContext, id: string): Promise<void> {
  const dir = backupDir(ctx.layout, id);
  await ctx.docker.must(
    'Restoring the files',
    ctx.docker.docker(
      [
        'run',
        '--rm',
        '-i',
        '-v',
        `${ctx.docker.volume('files')}:/data`,
        TOOL_IMAGE,
        'sh',
        '-c',
        'find /data -mindepth 1 -delete && tar -xzf - -C /data',
      ],
      { inputFile: path.join(dir, 'files.tar.gz') },
    ),
  );
}

/** `nexus backup restore`: database and files; the app is stopped meanwhile. */
export async function restoreBackup(ctx: BackupContext, id: string): Promise<void> {
  await verifyBackup(ctx.layout, id);
  await ctx.docker.must('Stopping the app', ctx.docker.stop(APP_SERVICES));
  await restoreDatabase(ctx, id);
  await restoreFiles(ctx, id);
}

export const RESTORE_TEST_DB = 'nexus_restore_test';

export interface RestoreTestResult {
  tables: number;
  tenants: number;
  migrationJournals: number;
  seconds: number;
}

/**
 * The restore test (docs/10 §6, P9-07): the backup's archives must match their checksums, the
 * file archives must read to the end, and the database must restore completely into a scratch
 * database next to the live one — every table of the archive present, the tenant and the
 * migration journals there. The scratch database is always dropped again.
 */
export async function restoreTest(ctx: BackupContext, id: string): Promise<RestoreTestResult> {
  const started = Date.now();
  await verifyBackup(ctx.layout, id);
  const dir = backupDir(ctx.layout, id);
  const user = ctx.env.require('POSTGRES_USER');
  const dump = path.join(dir, 'db.dump');
  for (const archive of ['files.tar.gz', 'license.tar.gz'])
    await ctx.docker.must(
      `Reading ${archive}`,
      ctx.docker.docker(['run', '--rm', '-i', TOOL_IMAGE, 'tar', '-tzf', '-'], {
        inputFile: path.join(dir, archive),
      }),
    );
  const toc = await ctx.docker.must(
    'Reading the database archive',
    ctx.docker.exec('postgres', ['pg_restore', '--list'], { inputFile: dump }),
  );
  const expectedTables = toc.stdout
    .split('\n')
    .filter((l) => /^\d+; \d+ \d+ TABLE (?!DATA |ATTACH )/.test(l)).length;
  const psql = (sql: string, db = 'postgres') =>
    ctx.docker.exec('postgres', [
      'psql',
      '-U',
      user,
      '-d',
      db,
      '-v',
      'ON_ERROR_STOP=1',
      '-tAc',
      sql,
    ]);
  const drop = () =>
    ctx.docker.exec('postgres', ['dropdb', '-U', user, '--if-exists', '--force', RESTORE_TEST_DB]);
  await drop();
  try {
    await ctx.docker.must(
      'Creating the scratch database',
      ctx.docker.exec('postgres', ['createdb', '-U', user, '-T', 'template0', RESTORE_TEST_DB]),
    );
    await ctx.docker.must(
      'Restoring into the scratch database',
      ctx.docker.exec(
        'postgres',
        ['pg_restore', '-U', user, '-d', RESTORE_TEST_DB, '--exit-on-error', '--no-owner'],
        { inputFile: dump },
      ),
    );
    const counts = await ctx.docker.must(
      'Checking the restored database',
      psql(
        "select (select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema'))" +
          " || '|' || (select count(*) from public.tenants)" +
          " || '|' || (select count(*) from pg_tables where schemaname = 'drizzle')",
        RESTORE_TEST_DB,
      ),
    );
    const [tables, tenants, journals] = counts.stdout.trim().split('|').map(Number) as [
      number,
      number,
      number,
    ];
    const problems: string[] = [];
    if (tables !== expectedTables)
      problems.push(`${tables} tables restored, the archive has ${expectedTables}`);
    if (!(tenants > 0)) problems.push('no tenant in the restored database');
    if (!(journals > 0)) problems.push('no migration journal in the restored database');
    if (problems.length)
      throw new InstallerError(`The restore test of ${id} failed: ${problems.join('; ')}`);
    return {
      tables,
      tenants,
      migrationJournals: journals,
      seconds: Math.round((Date.now() - started) / 1000),
    };
  } finally {
    await drop();
  }
}

export function deleteBackup(l: Layout, id: string): void {
  rmSync(backupDir(l, id), { recursive: true, force: true });
}

/** Total bytes of a backup's files. */
export const backupBytes = (b: BackupMeta): number =>
  Object.values(b.files).reduce((s, f) => s + f.bytes, 0);
