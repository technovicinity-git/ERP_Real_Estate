// The nightly backup (`nexus backup scheduled`, run by nexus-backup.timer; docs/10 §6, P9-07):
//   1. room on the disk (prune first when short; stop when still short);
//   2. back up (database while the app runs — pg_dump is one consistent snapshot);
//   3. copy offsite, encrypted, when a bucket is set up;
//   4. apply the retention policy here and in the bucket;
//   5. restore test once a week (or with --verify): the newest backup restored into a scratch DB;
//   6. write status/backup.json — the agent reads it and reports `lastBackup` in the heartbeat,
//      so the vendor sees a failed or missing backup as a `backup_failed` alert (04 §6).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { backupBytes, createBackup, deleteBackup, listBackups, restoreTest } from './backup.js';
import { Docker } from './docker.js';
import { InstallerError } from './errors.js';
import type { Runner } from './exec.js';
import { type Layout, lock, readEnv, readState } from './layout.js';
import { offsiteOf, pruneRemote, uploadBackup } from './offsite.js';
import type { Output } from './output.js';
import { retentionOf, SCHEDULED_LABEL, toKeep } from './retention.js';
import { diskOf } from './system.js';

export const RESTORE_TEST_DAYS = 7;
const GB = 1024 ** 3;

interface Step {
  at: string;
  ok: boolean;
  error?: string;
}

/** status/backup.json — no secrets: the agent container reads it. */
export interface BackupStatus {
  schema: 1;
  lastBackup: (Step & { id: string | null; bytes?: number }) | null;
  lastSuccessAt: string | null;
  offsite: (Step & { id: string | null }) | null;
  restoreTest: (Step & { id: string | null }) | null;
}

const statusFile = (l: Layout) => path.join(l.status, 'backup.json');

export function readBackupStatus(l: Layout): BackupStatus {
  try {
    return JSON.parse(readFileSync(statusFile(l), 'utf8')) as BackupStatus;
  } catch {
    return { schema: 1, lastBackup: null, lastSuccessAt: null, offsite: null, restoreTest: null };
  }
}

function writeBackupStatus(l: Layout, s: BackupStatus): void {
  mkdirSync(l.status, { recursive: true, mode: 0o755 });
  const tmp = `${statusFile(l)}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o644 });
  renameSync(tmp, statusFile(l));
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 1000);

export interface ScheduledContext {
  layout: Layout;
  runner: Runner;
  out: Output;
  now?: () => Date;
  /** Free bytes where the backups go (tests stub the disk). */
  freeBytes?: (dir: string) => number | null;
}

export interface ScheduledResult {
  ok: boolean;
  backupId: string | null;
  offsite: 'uploaded' | 'failed' | 'off';
  pruned: string[];
  restoreTest: 'passed' | 'failed' | 'not due';
}

/** Deletes local backups the policy does not keep. */
export function pruneLocal(l: Layout, env = readEnv(l)): string[] {
  const all = listBackups(l);
  const keep = toKeep(all, retentionOf(env));
  const doomed = all.filter((b) => !keep.has(b.id)).map((b) => b.id);
  for (const id of doomed) deleteBackup(l, id);
  return doomed;
}

export async function runScheduled(
  ctx: ScheduledContext,
  opts: { verify?: boolean } = {},
): Promise<ScheduledResult> {
  const l = ctx.layout;
  const out = ctx.out;
  const now = ctx.now ?? (() => new Date());
  const state = readState(l);
  const env = readEnv(l);
  const docker = Docker.of(ctx.runner, l.dir, env);
  const status = readBackupStatus(l);
  const result: ScheduledResult = {
    ok: true,
    backupId: null,
    offsite: 'off',
    pruned: [],
    restoreTest: 'not due',
  };
  const unlock = lock(l);
  try {
    // ---------------------------------------------------------------- 1. room
    const free = () => (ctx.freeBytes ?? ((d) => diskOf(d)?.free ?? null))(l.dir);
    const newest = listBackups(l)[0];
    const needed = (newest ? backupBytes(newest) * 1.2 : 0) + 2 * GB;
    if ((free() ?? Infinity) < needed) {
      result.pruned.push(...pruneLocal(l, env));
      if ((free() ?? Infinity) < needed)
        throw new InstallerError(
          `Not enough disk space for a backup (about ${(needed / GB).toFixed(1)} GB needed)`,
          'Free space or lower BACKUP_KEEP_* in .env; manual backups are never deleted automatically.',
        );
    }

    // ---------------------------------------------------------------- 2. back up
    out.step('Nightly backup');
    const meta = await createBackup(
      { layout: l, docker, env, version: state.version, now },
      SCHEDULED_LABEL,
    );
    result.backupId = meta.id;
    status.lastBackup = {
      id: meta.id,
      at: now().toISOString(),
      ok: true,
      bytes: backupBytes(meta),
    };
    status.lastSuccessAt = status.lastBackup.at;
    out.ok(`Backup ${meta.id} (${(backupBytes(meta) / 1_048_576).toFixed(1)} MB)`);

    // ---------------------------------------------------------------- 3. offsite
    const offsite = offsiteOf(env, now);
    if (offsite) {
      try {
        out.step(`Encrypted copy to the bucket ${offsite.bucket}`);
        await uploadBackup(l, offsite, meta.id);
        status.offsite = { id: meta.id, at: now().toISOString(), ok: true };
        result.offsite = 'uploaded';
        out.ok('Uploaded');
      } catch (e) {
        status.offsite = { id: meta.id, at: now().toISOString(), ok: false, error: message(e) };
        result.offsite = 'failed';
        result.ok = false;
        out.error(`Offsite copy failed: ${message(e)}`);
      }
    } else status.offsite = null;

    // ---------------------------------------------------------------- 4. retention
    result.pruned.push(...pruneLocal(l, env));
    if (offsite && result.offsite === 'uploaded') {
      try {
        result.pruned.push(
          ...(await pruneRemote(offsite, retentionOf(env), now())).map((id) => `offsite:${id}`),
        );
      } catch (e) {
        out.warn(`Old offsite copies could not be deleted: ${message(e)}`);
      }
    }
    if (result.pruned.length)
      out.ok(`Deleted by the retention policy: ${result.pruned.join(', ')}`);

    // ---------------------------------------------------------------- 5. restore test
    const lastTest = status.restoreTest?.ok ? Date.parse(status.restoreTest.at) : 0;
    if (opts.verify || now().getTime() - lastTest >= RESTORE_TEST_DAYS * 86_400_000) {
      out.step(`Restore test of ${meta.id}`);
      try {
        const r = await restoreTest({ layout: l, docker, env, version: state.version }, meta.id);
        status.restoreTest = { id: meta.id, at: now().toISOString(), ok: true };
        result.restoreTest = 'passed';
        out.ok(`Restored ${r.tables} tables into a scratch database in ${r.seconds} s`);
      } catch (e) {
        status.restoreTest = { id: meta.id, at: now().toISOString(), ok: false, error: message(e) };
        result.restoreTest = 'failed';
        result.ok = false;
        out.error(message(e));
      }
    }
    return result;
  } catch (e) {
    result.ok = false;
    status.lastBackup = {
      id: result.backupId,
      at: now().toISOString(),
      ok: false,
      error: message(e),
    };
    throw e;
  } finally {
    writeBackupStatus(l, status);
    unlock();
  }
}

/** `nexus backup verify [id]`: the restore test on demand (newest backup by default). */
export async function verifyNow(
  ctx: ScheduledContext,
  id?: string,
): Promise<{ id: string; tables: number; seconds: number }> {
  const l = ctx.layout;
  const env = readEnv(l);
  const target = id ?? listBackups(l)[0]?.id;
  if (!target) throw new InstallerError('No backup to test yet', 'Run `nexus backup now` first.');
  const unlock = lock(l);
  const status = readBackupStatus(l);
  const now = ctx.now ?? (() => new Date());
  try {
    const r = await restoreTest(
      { layout: l, docker: Docker.of(ctx.runner, l.dir, env), env, version: readState(l).version },
      target,
    );
    status.restoreTest = { id: target, at: now().toISOString(), ok: true };
    return { id: target, tables: r.tables, seconds: r.seconds };
  } catch (e) {
    status.restoreTest = { id: target, at: now().toISOString(), ok: false, error: message(e) };
    throw e;
  } finally {
    writeBackupStatus(l, status);
    unlock();
  }
}
