// The install folder (default /opt/nexus) and the installer's own record of it.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { EnvFile } from './env-file.js';
import { InstallerError } from './errors.js';

export const DEFAULT_DIR = '/opt/nexus';

export interface Layout {
  dir: string;
  compose: string;
  override: string;
  env: string;
  caddyfile: string;
  backups: string;
  support: string;
  state: string;
  lock: string;
  /** Status files the agent reads (backup.json), mounted read-only into its container. */
  status: string;
}

export function layout(dir: string): Layout {
  const d = path.resolve(dir);
  return {
    dir: d,
    compose: path.join(d, 'compose.yaml'),
    override: path.join(d, 'compose.override.yaml'),
    env: path.join(d, '.env'),
    caddyfile: path.join(d, 'Caddyfile'),
    backups: path.join(d, 'backups'),
    support: path.join(d, 'support'),
    state: path.join(d, 'installer.json'),
    lock: path.join(d, '.nexus.lock'),
    status: path.join(d, 'status'),
  };
}

/** One update attempt (newest last), as the updater recorded it. */
export interface UpdateRecord {
  at: string;
  from: string;
  to: string;
  result: 'applied' | 'rolled_back' | 'failed';
  backupId: string | null;
  error?: string;
}

export interface InstallState {
  version: string;
  mode: 'production' | 'development';
  installedAt: string;
  domain: string;
  /** Image references in use (NEXUS_IMAGE_* values). */
  images: Record<string, string>;
  updates: UpdateRecord[];
}

export function readState(l: Layout): InstallState {
  if (!existsSync(l.state))
    throw new InstallerError(
      `No Nexus install in ${l.dir}`,
      'Run `nexus install` first, or pass --dir.',
    );
  return JSON.parse(readFileSync(l.state, 'utf8')) as InstallState;
}

export function writeState(l: Layout, state: InstallState): void {
  state.updates = state.updates.slice(-50);
  writeFileSync(l.state, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

export function readEnv(l: Layout): EnvFile {
  if (!existsSync(l.env)) throw new InstallerError(`${l.env} is missing`);
  return EnvFile.parse(readFileSync(l.env, 'utf8'));
}

export function writeEnv(l: Layout, env: EnvFile): void {
  writeFileSync(l.env, env.toString(), { mode: 0o600 });
}

/** One update, backup or restore at a time. */
export function lock(l: Layout): () => void {
  if (existsSync(l.lock))
    throw new InstallerError(
      'Another update, backup or restore is running',
      `If not, delete ${l.lock}.`,
    );
  writeFileSync(l.lock, String(process.pid));
  return () => rmSync(l.lock, { force: true });
}
