// `nexus status`, `nexus doctor` and `nexus support-token` (docs/10 §4, P9-05).
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';

import { listBackups } from './backup.js';
import { agentResult, Docker, type ServiceState } from './docker.js';
import type { Runner } from './exec.js';
import { type InstallState, type Layout, readEnv, readState } from './layout.js';
import { type Check, diskOf, hostChecks } from './system.js';

export interface InspectContext {
  layout: Layout;
  runner: Runner;
  now?: () => Date;
}

interface AgentStatus {
  version: string;
  license: { mode: string; state: string; reasons: string[]; expiresAt: string | null };
  packageVersion: number | null;
  integrity: { status: string; problems: string[] };
}

export interface StatusReport {
  version: string;
  mode: InstallState['mode'];
  url: string;
  services: ServiceState[];
  license: AgentStatus['license'] | null;
  integrity: AgentStatus['integrity'] | null;
  lastBackup: { id: string; createdAt: string } | null;
  lastUpdate: InstallState['updates'][number] | null;
}

async function agentStatus(docker: Docker): Promise<AgentStatus | null> {
  const r = await docker.runJob('agent', ['status']);
  return r.code === 0 ? agentResult<AgentStatus>(r.stdout) : null;
}

export async function status(ctx: InspectContext): Promise<StatusReport> {
  const state = readState(ctx.layout);
  const env = readEnv(ctx.layout);
  const docker = Docker.of(ctx.runner, ctx.layout.dir, env);
  const agent = state.mode === 'production' ? await agentStatus(docker) : null;
  const backup = listBackups(ctx.layout)[0];
  return {
    version: state.version,
    mode: state.mode,
    url:
      state.mode === 'production'
        ? `https://${state.domain}`
        : `http://localhost:${env.get('HTTP_PORT') ?? '80'}`,
    services: (await docker.ps()).filter((s) => !['migrate', 'seed'].includes(s.service)),
    license: agent?.license ?? null,
    integrity: agent?.integrity ?? null,
    lastBackup: backup ? { id: backup.id, createdAt: backup.createdAt } : null,
    lastUpdate: state.updates.at(-1) ?? null,
  };
}

/** Days a TLS certificate stays valid (null when the site can't be reached over TLS). */
function certificateDays(host: string, now: Date): Promise<number | null> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 8000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      resolve(
        cert.valid_to ? Math.floor((Date.parse(cert.valid_to) - now.getTime()) / 86_400_000) : null,
      );
    });
    socket.on('error', () => resolve(null));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

const EXPECTED = ['postgres', 'valkey', 'api', 'worker', 'web', 'proxy'];

export async function doctor(ctx: InspectContext): Promise<Check[]> {
  const now = (ctx.now ?? (() => new Date()))();
  const state = readState(ctx.layout);
  const production = state.mode === 'production';
  const checks = await hostChecks(ctx.runner, {
    dir: ctx.layout.dir,
    production,
    ports: [],
    running: true,
  });
  const report = await status(ctx);
  const expected = production ? [...EXPECTED, 'agent'] : EXPECTED;
  for (const name of expected) {
    const s = report.services.find((x) => x.service === name);
    const healthy = s?.state === 'running' && (s.health === '' || s.health === 'healthy');
    checks.push({
      name: `Service ${name}`,
      status: healthy ? 'ok' : 'fail',
      detail: s ? `${s.state}${s.health ? ` (${s.health})` : ''}` : 'not running',
    });
  }
  const disk = diskOf(ctx.layout.dir);
  if (disk) {
    const pct = (disk.free / disk.total) * 100;
    checks.push({
      name: 'Disk free',
      status: pct >= 10 ? 'ok' : pct >= 5 ? 'warn' : 'fail',
      detail: `${pct.toFixed(0)} % free`,
    });
  }
  if (production) {
    try {
      const addrs = await dns.lookup(state.domain, { all: true });
      checks.push({
        name: 'DNS',
        status: 'ok',
        detail: `${state.domain} → ${addrs.map((a) => a.address).join(', ')}`,
      });
    } catch {
      checks.push({ name: 'DNS', status: 'fail', detail: `${state.domain} does not resolve` });
    }
    const days = await certificateDays(state.domain, now);
    checks.push({
      name: 'TLS certificate',
      status: days === null ? 'fail' : days >= 14 ? 'ok' : 'warn',
      detail: days === null ? 'https is not reachable' : `valid for ${days} more days`,
    });
    const lic = report.license;
    checks.push({
      name: 'License',
      status: !lic
        ? 'fail'
        : lic.state === 'active'
          ? 'ok'
          : lic.state === 'grace'
            ? 'warn'
            : 'fail',
      detail: lic
        ? `${lic.state}${lic.reasons.length ? ` (${lic.reasons.join(', ')})` : ''}`
        : 'the agent did not answer',
    });
    if (report.integrity)
      checks.push({
        name: 'Integrity',
        status: report.integrity.status === 'ok' ? 'ok' : 'fail',
        detail:
          report.integrity.status === 'ok'
            ? 'files and configuration unchanged'
            : report.integrity.problems.slice(0, 3).join('; '),
      });
  }
  const last = report.lastBackup;
  const ageHours = last ? (now.getTime() - Date.parse(last.createdAt)) / 3_600_000 : null;
  checks.push({
    name: 'Backup',
    status: ageHours !== null && ageHours <= 48 ? 'ok' : 'warn',
    detail: last
      ? `latest ${last.id} (${Math.round(ageHours!)} h ago)`
      : 'no backup yet — run `nexus backup now`',
  });
  return checks;
}

/**
 * A support bundle: versions, status, doctor results and the last log lines of every service,
 * with every secret of .env blanked out. Its code is what the client tells support.
 */
export async function supportBundle(ctx: InspectContext): Promise<{ code: string; file: string }> {
  const env = readEnv(ctx.layout);
  const docker = Docker.of(ctx.runner, ctx.layout.dir, env);
  const code = `NX-SUP-${randomBytes(4).toString('hex').toUpperCase()}`;
  const redact = (text: string) => {
    let out = text;
    for (const s of env.secrets()) out = out.split(s).join('***');
    return out;
  };
  const logs = await docker.compose(['logs', '--no-color', '--timestamps', '--tail', '500']);
  const report = {
    code,
    createdAt: (ctx.now ?? (() => new Date()))().toISOString(),
    status: await status(ctx),
    doctor: await doctor(ctx),
    state: readState(ctx.layout),
  };
  mkdirSync(ctx.layout.support, { recursive: true, mode: 0o700 });
  const file = path.join(ctx.layout.support, `${code}.txt`);
  writeFileSync(
    file,
    redact(
      `${JSON.stringify(report, null, 2)}\n\n===== logs (last 500 lines per service) =====\n${logs.stdout}${logs.stderr}`,
    ),
    { mode: 0o600 },
  );
  return { code, file };
}
