// `nexus update` (docs/10 §5, P9-06). The agent (in its container, with the install's key and the
// compiled-in release keys) says which release is next and checks its signed manifest; this
// updater (on the host) does the Docker side:
//   1. check every image's vendor signature, pull by digest;
//   2. stop the app (the proxy shows the maintenance page) and back up the database, files and
//      license state — taken while nothing writes, so a rollback loses nothing; no backup, no
//      update (the app starts again unchanged);
//   3. switch the image references;
//   4. migrate, start, wait for the health checks (2 minutes);
//   5. on any failure: previous images back, the database restored from the backup, start again — and report `rolled_back` (or `failed` when even the
//      rollback is unhealthy) to the control plane; success reports `applied`.
import { existsSync, rmSync, writeFileSync } from 'node:fs';

import { type BackupMeta, createBackup, restoreDatabase } from './backup.js';
import { agentResult, APP_SERVICES, Docker } from './docker.js';
import { InstallerError } from './errors.js';
import { type Runner, tail } from './exec.js';
import { type ImageRefs, imagesOf, localImages, setImages, signedReleaseImages } from './images.js';
import {
  type Layout,
  readEnv,
  readState,
  type UpdateRecord,
  writeEnv,
  writeState,
} from './layout.js';
import type { Output } from './output.js';

export const HEALTH_TIMEOUT_SECONDS = 120;

export interface UpdateOptions {
  /** A specific (newer) version; default: what the control plane offers. */
  version?: string | undefined;
  /** Timer run: quiet when there is nothing to do, honours NEXUS_AUTO_UPDATE=false. */
  auto: boolean;
  /** Development installs: locally built images of that tag (no agent, no signatures). */
  imagesTag?: string | undefined;
}

export interface UpdateContext {
  layout: Layout;
  runner: Runner;
  out: Output;
  now?: () => Date;
  resolveImages?: (version: string, digests: Record<string, string>) => Promise<ImageRefs>;
}

type Offer = {
  status: 'offer' | 'none' | 'refused';
  version?: string;
  changelog?: string;
  imageDigests?: Record<string, string>;
  reason?: string;
};

export type UpdateOutcome =
  | { result: 'up_to_date' | 'skipped' }
  | { result: 'applied'; from: string; to: string; backupId: string }
  | { result: 'rolled_back' | 'failed'; from: string; to: string; backupId: string; error: string };

function lock(l: Layout): () => void {
  if (existsSync(l.lock))
    throw new InstallerError('Another update or restore is running', `If not, delete ${l.lock}.`);
  writeFileSync(l.lock, String(process.pid));
  return () => rmSync(l.lock, { force: true });
}

export async function update(ctx: UpdateContext, o: UpdateOptions): Promise<UpdateOutcome> {
  const l = ctx.layout;
  const out = ctx.out;
  const state = readState(l);
  const env = readEnv(l);
  const docker = Docker.of(ctx.runner, l.dir, env);
  const production = state.mode === 'production';
  if (o.auto && env.get('NEXUS_AUTO_UPDATE') === 'false') return { result: 'skipped' };
  const unlock = lock(l);
  try {
    // ------------------------------------------------------------ what to install
    let target: string;
    let images: ImageRefs;
    if (production) {
      out.step('Asking for the next release');
      const r = await docker.runJob('agent', [
        'release-check',
        '--current',
        state.version,
        ...(o.version ? ['--version', o.version] : []),
      ]);
      const offer = agentResult<Offer>(r.stdout);
      if (!offer)
        throw new InstallerError(
          `The agent could not check for updates:\n${tail(r.stderr || r.stdout)}`,
        );
      if (offer.status === 'none') {
        if (!o.auto) out.ok(`Version ${state.version} is the latest`);
        return { result: 'up_to_date' };
      }
      if (offer.status === 'refused')
        throw new InstallerError(`The update was refused: ${offer.reason ?? 'unknown reason'}`);
      target = offer.version!;
      out.ok(
        `Release ${target} is available${offer.changelog ? `: ${offer.changelog.split('\n')[0]}` : ''}`,
      );
      out.step('Checking the vendor signatures of the new images');
      images = await (
        ctx.resolveImages ??
        ((version, digests) =>
          signedReleaseImages({
            access: {
              registry: env.require('NEXUS_REGISTRY'),
              username: env.require('REGISTRY_USERNAME'),
              token: env.require('REGISTRY_TOKEN'),
            },
            version,
            digests,
            production: true,
          }))
      )(target, offer.imageDigests ?? {});
      out.ok('All images are signed by the vendor');
    } else {
      if (!o.imagesTag || !o.version)
        throw new InstallerError(
          'A development install updates to local images: pass --images-tag and --version',
        );
      target = o.version;
      images = localImages(o.imagesTag);
    }
    const from = state.version;
    const previous = imagesOf(env);

    if (production) {
      out.step('Downloading the new images');
      for (const ref of Object.values(images))
        await docker.must(
          `Downloading ${ref}`,
          docker.docker(['pull', '--quiet', ref], { timeoutMs: 30 * 60_000 }),
        );
    }

    // ------------------------------------------------------------ stop, then back up
    out.step(`Updating ${from} → ${target}: maintenance page on, backing up`);
    await docker.must('Stopping the app', docker.stop(APP_SERVICES));
    let backup: BackupMeta;
    try {
      backup = await createBackup(
        { layout: l, docker, env, version: from, ...(ctx.now ? { now: ctx.now } : {}) },
        `pre-update-${target}`,
      );
    } catch (error) {
      await docker.up([], HEALTH_TIMEOUT_SECONDS);
      throw new InstallerError(
        `No update without a backup: ${error instanceof Error ? error.message : String(error)}`,
        `Nothing was changed; ${from} runs again.`,
      );
    }
    out.ok(`Backup ${backup.id}`);

    // ------------------------------------------------------------ switch
    setImages(env, images);
    env.set('NEXUS_VERSION', target);
    writeEnv(l, env);
    let error: string | null = null;
    const migration = await docker.runJob('migrate');
    if (migration.code !== 0)
      error = `The migration failed:\n${tail(migration.stderr || migration.stdout)}`;
    else {
      const up = await docker.up([], HEALTH_TIMEOUT_SECONDS);
      if (up.code !== 0)
        error = `The new version did not become healthy within ${HEALTH_TIMEOUT_SECONDS} s:\n${tail(up.stderr || up.stdout)}`;
    }

    const record = (result: UpdateRecord['result'], err?: string) => {
      state.updates.push({
        at: (ctx.now ?? (() => new Date()))().toISOString(),
        from,
        to: target,
        result,
        backupId: backup.id,
        ...(err ? { error: err } : {}),
      });
    };
    const report = async (status: UpdateRecord['result'], err?: string) => {
      if (!production) return;
      const r = await docker.runJob('agent', [
        'release-report',
        target,
        status,
        '--from',
        from,
        '--backup',
        backup.id,
        ...(err ? ['--error', err.slice(0, 1500)] : []),
      ]);
      if (r.code !== 0)
        out.warn('The control plane could not be told; the next heartbeat shows the version.');
    };

    if (!error) {
      state.version = target;
      state.images = images;
      record('applied');
      writeState(l, state);
      await report('applied');
      out.ok(`Updated to ${target}`);
      return { result: 'applied', from, to: target, backupId: backup.id };
    }

    // ------------------------------------------------------------ rollback
    out.warn(error);
    out.step(`Rolling back to ${from}`);
    await docker.stop(APP_SERVICES);
    setImages(env, previous);
    env.set('NEXUS_VERSION', from);
    writeEnv(l, env);
    let rollbackProblem: string | null = null;
    // The migration may have changed the schema (even when it failed half-way): put it back.
    try {
      await restoreDatabase({ layout: l, docker, env, version: from }, backup.id);
      out.ok(`Database restored from ${backup.id}`);
    } catch (e) {
      rollbackProblem = e instanceof Error ? e.message : String(e);
    }
    const back = await docker.up([], HEALTH_TIMEOUT_SECONDS);
    if (back.code !== 0)
      rollbackProblem ??= `The previous version is not healthy either:\n${tail(back.stderr || back.stdout)}`;
    const result = rollbackProblem ? 'failed' : 'rolled_back';
    const message = rollbackProblem ? `${error}\nRollback: ${rollbackProblem}` : error;
    record(result, message);
    writeState(l, state);
    await report(result, message);
    if (rollbackProblem) out.error(`Rollback had problems — contact support. ${rollbackProblem}`);
    else out.ok(`Back on ${from}; nothing was lost`);
    return { result, from, to: target, backupId: backup.id, error: message };
  } finally {
    unlock();
  }
}
