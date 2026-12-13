// Host checks (docs/10 §2): before an install and in `nexus doctor`. A failed check stops an
// install; a warning is shown and the install goes on.
import { existsSync, statfsSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import type { Runner } from './exec.js';

export type CheckStatus = 'ok' | 'warn' | 'fail';
export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

const GB = 1024 ** 3;

/** Free and total bytes of the disk holding `dir` (or its nearest existing parent). */
export function diskOf(dir: string): { free: number; total: number } | null {
  let d = path.resolve(dir);
  while (!existsSync(d)) {
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  try {
    const s = statfsSync(d);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

export function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '0.0.0.0', () => server.close(() => resolve(true)));
  });
}

export async function dockerVersions(
  runner: Runner,
): Promise<{ engine: string | null; compose: string | null }> {
  const engine = await runner.run('docker', ['version', '--format', '{{.Server.Version}}']);
  const compose = await runner.run('docker', ['compose', 'version', '--short']);
  return {
    engine: engine.code === 0 ? engine.stdout.trim() : null,
    compose: compose.code === 0 ? compose.stdout.trim().replace(/^v/, '') : null,
  };
}

const major = (v: string) => Number(v.split('.')[0]);
const minor = (v: string) => Number(v.split('.')[1] ?? 0);

export interface HostCheckOptions {
  dir: string;
  production: boolean;
  ports: number[];
  /** Skip the port checks (the stack is already running: doctor). */
  running?: boolean;
}

export async function hostChecks(runner: Runner, opts: HostCheckOptions): Promise<Check[]> {
  const checks: Check[] = [];
  const linux = process.platform === 'linux';
  checks.push({
    name: 'Operating system',
    status: linux ? 'ok' : opts.production ? 'fail' : 'warn',
    detail: linux
      ? `${os.type()} ${os.release()}`
      : `${process.platform} (client installs need Linux)`,
  });
  // Images are published for linux/amd64 and linux/arm64 (P9-08), e.g. Oracle's Ampere servers.
  const arch = os.arch();
  const known = arch === 'x64' || arch === 'arm64';
  checks.push({
    name: 'CPU type',
    status: known ? 'ok' : 'fail',
    detail: known ? arch : `${arch} (images exist for x64 and arm64 only)`,
  });
  const cpus = os.cpus().length;
  checks.push({
    name: 'CPU',
    status: cpus >= 4 ? 'ok' : 'warn',
    detail: `${cpus} cores (4 or more recommended)`,
  });
  const ram = os.totalmem() / GB;
  checks.push({
    name: 'Memory',
    status: ram >= 7.5 ? 'ok' : ram >= 3.5 ? 'warn' : 'fail',
    detail: `${ram.toFixed(1)} GB (8 GB recommended, 4 GB minimum)`,
  });
  const disk = diskOf(opts.dir);
  if (disk) {
    const free = disk.free / GB;
    checks.push({
      name: 'Disk',
      status: free >= 40 ? 'ok' : free >= 10 ? 'warn' : 'fail',
      detail: `${free.toFixed(0)} GB free of ${(disk.total / GB).toFixed(0)} GB (100 GB disk recommended)`,
    });
  }
  const { engine, compose } = await dockerVersions(runner);
  checks.push({
    name: 'Docker Engine',
    status: engine && major(engine) >= 24 ? 'ok' : 'fail',
    detail: engine ? `version ${engine} (24 or newer)` : 'not installed or not running',
  });
  checks.push({
    name: 'Docker Compose',
    status:
      compose && (major(compose) > 2 || (major(compose) === 2 && minor(compose) >= 20))
        ? 'ok'
        : 'fail',
    detail: compose ? `version ${compose} (2.20 or newer)` : 'the compose plugin is missing',
  });
  if (!opts.running) {
    for (const port of opts.ports) {
      const free = await portFree(port);
      checks.push({
        name: `Port ${port}`,
        status: free ? 'ok' : 'fail',
        detail: free ? 'free' : 'already in use by another program',
      });
    }
  }
  return checks;
}

export const failed = (checks: readonly Check[]) => checks.filter((c) => c.status === 'fail');
