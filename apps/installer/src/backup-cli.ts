// `nexus backup …` (docs/10 §6; P9-05 now/list/restore, P9-07 the rest).
import { type Args, flag, has } from './args.js';
import { backupBytes, createBackup, deleteBackup, listBackups, restoreBackup } from './backup.js';
import { newBackupKey } from './backup-crypto.js';
import { Docker } from './docker.js';
import { InstallerError } from './errors.js';
import type { Runner } from './exec.js';
import { type Layout, lock, readEnv, readState, writeEnv } from './layout.js';
import { fetchBackup, listRemote, OFFSITE_ENV, offsiteOf, testOffsite } from './offsite.js';
import type { Output } from './output.js';
import { kindOf } from './retention.js';
import { pruneLocal, readBackupStatus, runScheduled, verifyNow } from './schedule.js';
import { installTimer, removeTimer, validTime } from './systemd.js';

export const BACKUP_USAGE = `Usage:
  nexus backup now [label]          back up now (kept until deleted)
  nexus backup list [--offsite]     backups here, or the encrypted copies in the bucket
  nexus backup restore <id>         put a backup back (asks for confirmation)
  nexus backup verify [id]          restore test into a scratch database (newest by default)
  nexus backup delete <id>          delete a backup on this server
  nexus backup prune                apply the retention policy (BACKUP_KEEP_* in .env)
  nexus backup schedule [--time HH:MM] | off   the nightly backup timer
  nexus backup scheduled [--verify] what the timer runs
  nexus backup offsite setup --endpoint <url> --bucket <name> --access-key <id> [--secret-key <s>]
                         [--region <r>] [--prefix <p>] [--virtual-host] [--backup-key <key>]
  nexus backup offsite test | off
  nexus backup fetch <id> [--backup-key <key>]   download and decrypt a copy from the bucket`;

export interface BackupCliContext {
  layout: Layout;
  runner: Runner;
  out: Output;
  print: (text: string) => void;
}

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

export async function backupCommand(args: Args, ctx: BackupCliContext): Promise<number> {
  const { layout: l, runner, out, print } = ctx;
  const json = has(args, 'json');
  const [sub, arg] = args.positional;
  if (!sub || sub === 'help') {
    print(BACKUP_USAGE);
    return 0;
  }

  if (sub === 'list' && has(args, 'offsite')) {
    const offsite = offsiteOf(readEnv(l));
    if (!offsite) throw new InstallerError('No offsite bucket is set up', BACKUP_USAGE);
    const remote = await listRemote(offsite);
    if (json) print(JSON.stringify(remote, null, 2));
    else if (!remote.length) print('No copies in the bucket yet.');
    else
      for (const r of remote) print(`${r.id}  ${mb(r.bytes)}${r.complete ? '' : '  (incomplete)'}`);
    return 0;
  }
  if (sub === 'list') {
    const all = listBackups(l);
    const status = readBackupStatus(l);
    if (json) print(JSON.stringify({ backups: all, status }, null, 2));
    else if (!all.length) print('No backups yet.');
    else {
      for (const b of all)
        print(
          `${b.id}  ${kindOf(b.label).padEnd(10)}  version ${b.version}  ${mb(backupBytes(b))}`,
        );
      if (status.restoreTest)
        print(
          `Last restore test: ${status.restoreTest.id} ${status.restoreTest.ok ? 'passed' : 'FAILED'} (${status.restoreTest.at})`,
        );
    }
    return 0;
  }

  const state = readState(l);
  const env = readEnv(l);
  const docker = Docker.of(runner, l.dir, env);
  const backupCtx = { layout: l, docker, env, version: state.version };

  switch (sub) {
    case 'now': {
      const unlock = lock(l);
      try {
        out.step('Backing up');
        const b = await createBackup(backupCtx, arg);
        out.ok(`Backup ${b.id} (${mb(backupBytes(b))}) in ${l.backups}`);
      } finally {
        unlock();
      }
      return 0;
    }
    case 'restore': {
      if (!arg) break;
      if (!(await out.confirm(`Replace the current database and files with backup ${arg}?`)))
        throw new InstallerError('Not confirmed — nothing was changed', 'Pass --yes to confirm.');
      const unlock = lock(l);
      try {
        out.step(`Restoring ${arg}`);
        await restoreBackup(backupCtx, arg);
        await docker.must('Starting the ERP', docker.up([], 300));
      } finally {
        unlock();
      }
      out.ok(`Backup ${arg} restored and the ERP is running`);
      return 0;
    }
    case 'verify': {
      out.step('Restore test');
      const r = await verifyNow({ layout: l, runner, out }, arg);
      out.ok(
        `Backup ${r.id}: ${r.tables} tables restored into a scratch database in ${r.seconds} s`,
      );
      return 0;
    }
    case 'delete': {
      if (!arg) break;
      if (!(await out.confirm(`Delete backup ${arg} from this server?`)))
        throw new InstallerError('Not confirmed — nothing was deleted', 'Pass --yes to confirm.');
      deleteBackup(l, arg);
      out.ok(`Backup ${arg} deleted`);
      return 0;
    }
    case 'prune': {
      const unlock = lock(l);
      try {
        const gone = pruneLocal(l, env);
        out.ok(gone.length ? `Deleted: ${gone.join(', ')}` : 'Nothing to delete');
      } finally {
        unlock();
      }
      return 0;
    }
    case 'scheduled': {
      const r = await runScheduled({ layout: l, runner, out }, { verify: has(args, 'verify') });
      if (json) print(JSON.stringify(r));
      return r.ok ? 0 : 1;
    }
    case 'schedule': {
      if (arg === 'off') {
        await removeTimer(runner, 'backup');
        out.ok('Nightly backups are off');
        return 0;
      }
      const time = flag(args, 'time') ?? env.get('BACKUP_TIME') ?? '02:00';
      if (!validTime(time)) throw new InstallerError('--time must be HH:MM (24 h, Asia/Dhaka)');
      env.set('BACKUP_TIME', time);
      writeEnv(l, env);
      const t = await installTimer(runner, 'backup', { dir: l.dir, time });
      if (!t.ok) throw new InstallerError(t.detail);
      out.ok(t.detail);
      return 0;
    }
    case 'offsite':
      return offsiteCommand(args, ctx, arg);
    case 'fetch': {
      if (!arg) break;
      const key = flag(args, 'backup-key') ?? env.get(OFFSITE_ENV.backupKey);
      if (key && !env.get(OFFSITE_ENV.backupKey)) env.set(OFFSITE_ENV.backupKey, key);
      const offsite = offsiteOf(env);
      if (!offsite)
        throw new InstallerError(
          'No offsite bucket is set up',
          'Run `nexus backup offsite setup` with the same bucket first.',
        );
      out.step(`Downloading ${arg} from ${offsite.bucket}`);
      await fetchBackup(l, offsite, arg);
      out.ok(
        `Backup ${arg} is here and its checksums match — \`nexus backup restore ${arg}\` puts it back`,
      );
      return 0;
    }
  }
  throw new InstallerError(`Unknown backup command${sub ? `: ${sub}` : ''}`, BACKUP_USAGE);
}

async function offsiteCommand(args: Args, ctx: BackupCliContext, action?: string): Promise<number> {
  const { layout: l, out, print } = ctx;
  const env = readEnv(l);
  if (action === 'setup') {
    const endpoint = flag(args, 'endpoint');
    const bucket = flag(args, 'bucket');
    const accessKey = flag(args, 'access-key');
    const secretKey = flag(args, 'secret-key') ?? process.env.NEXUS_S3_SECRET_KEY;
    if (!endpoint || !bucket || !accessKey || !secretKey)
      throw new InstallerError(
        '--endpoint, --bucket, --access-key and --secret-key (or NEXUS_S3_SECRET_KEY) are required',
        BACKUP_USAGE,
      );
    const existingKey = env.get(OFFSITE_ENV.backupKey);
    const backupKey = flag(args, 'backup-key') ?? existingKey ?? newBackupKey();
    const draft = env.clone();
    draft
      .set(OFFSITE_ENV.endpoint, endpoint)
      .set(OFFSITE_ENV.region, flag(args, 'region') ?? 'us-east-1')
      .set(OFFSITE_ENV.bucket, bucket)
      .set(OFFSITE_ENV.accessKey, accessKey)
      .set(OFFSITE_ENV.secretKey, secretKey)
      .set(OFFSITE_ENV.pathStyle, has(args, 'virtual-host') ? 'false' : 'true')
      .set(OFFSITE_ENV.backupKey, backupKey);
    const prefix = flag(args, 'prefix');
    if (prefix) draft.set(OFFSITE_ENV.prefix, prefix);
    out.step(`Checking the bucket ${bucket}`);
    await testOffsite(offsiteOf(draft)!);
    writeEnv(l, draft);
    out.ok('The bucket works: an encrypted test file was written, read back and deleted');
    if (!existingKey && !flag(args, 'backup-key')) {
      print('');
      print('BACKUP KEY — write it down and keep it away from this server:');
      print(`  ${backupKey}`);
      print('Without it the offsite copies cannot be decrypted (e.g. after losing this server).');
      print('It is also in .env as BACKUP_ENCRYPTION_KEY.');
    }
    return 0;
  }
  const offsite = offsiteOf(env);
  if (action === 'test') {
    if (!offsite) throw new InstallerError('No offsite bucket is set up', BACKUP_USAGE);
    await testOffsite(offsite);
    out.ok(`The bucket ${offsite.bucket} works and the backup key decrypts its copies`);
    return 0;
  }
  if (action === 'off') {
    for (const k of Object.values(OFFSITE_ENV)) if (k !== OFFSITE_ENV.backupKey) env.unset(k);
    writeEnv(l, env);
    out.ok('Offsite copies are off (copies in the bucket are kept; the backup key stays in .env)');
    return 0;
  }
  throw new InstallerError('Usage: nexus backup offsite setup | test | off', BACKUP_USAGE);
}
