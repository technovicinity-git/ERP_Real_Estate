import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseArgs } from '../../src/args.js';
import { RUNTIME_FILES } from '../../src/assets.generated.js';
import { backupId, listBackups } from '../../src/backup.js';
import { run } from '../../src/cli.js';
import { agentResult } from '../../src/docker.js';
import { EnvFile } from '../../src/env-file.js';
import { InstallerError } from '../../src/errors.js';
import type { localImages } from '../../src/images.js';
import { install, type InstallOptions, validateInstall } from '../../src/install.js';
import { type Layout, layout, readEnv, readState } from '../../src/layout.js';
import { hostChecks } from '../../src/system.js';
import { timerUnits } from '../../src/systemd.js';
import { addTuning, tuningFor } from '../../src/tuning.js';
import { update } from '../../src/update.js';
import { FakeRunner, healthyDocker, SilentOutput } from './fake.js';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const signed = (tag: string) =>
  Object.fromEntries(
    ['erp-api', 'erp-worker', 'erp-web', 'agent'].map((i) => [
      i,
      `registry.test/nexus/${i}@sha256:${tag.repeat(64).slice(0, 64)}`,
    ]),
  ) as ReturnType<typeof localImages>;

/** A machine that meets every requirement (the real checks look at the PC running the tests). */
const okChecks = () => Promise.resolve([{ name: 'Disk', status: 'ok' as const, detail: 'stub' }]);

let dir: string;
let l: Layout;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'nexus-installer-'));
  l = layout(path.join(dir, 'nexus'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const devOptions = (): InstallOptions => ({
  mode: 'development',
  domain: 'localhost',
  email: 'admin@example.com',
  version: '1.0.0',
  controlPlaneUrl: 'http://localhost:4100',
  imagesTag: 'local',
  tenantCode: 'main',
  companyCode: 'ACME',
  companyName: 'Acme Properties Ltd',
  adminUsername: 'admin',
  adminFullName: 'Administrator',
  httpPort: 41_000 + Math.floor(Math.random() * 2000),
  httpsPort: 8443,
  skipChecks: false,
  installDocker: false,
  timer: false,
  project: 'nexus',
});

const prodOptions = (): InstallOptions => ({
  ...devOptions(),
  mode: 'production',
  imagesTag: undefined,
  domain: 'erp.acme.com.bd',
  licenseKey: 'NX-LIC-TEST-KEY',
  registry: { registry: 'registry.test', username: 'inst-1', token: 'pull-token-0123456789' },
  skipChecks: true,
});

describe('arguments and .env', () => {
  it('parses commands, flags, switches and = values', () => {
    const a = parseArgs([
      'backup',
      'restore',
      '20261213-031500',
      '--dir',
      '/srv/nx',
      '--yes',
      '--http-port=8080',
    ]);
    expect(a.command).toBe('backup');
    expect(a.positional).toEqual(['restore', '20261213-031500']);
    expect(a.flags.get('dir')).toBe('/srv/nx');
    expect(a.flags.get('yes')).toBe(true);
    expect(a.flags.get('http-port')).toBe('8080');
  });

  it('keeps comments, replaces values, refuses unsafe values and lists secrets', () => {
    const env = EnvFile.parse('# head\nPOSTGRES_PASSWORD=abcdefgh12345\nHTTP_PORT=80\n');
    env.set('HTTP_PORT', '8080').set('NEXUS_VERSION', '1.2.0');
    expect(env.toString()).toBe(
      '# head\nPOSTGRES_PASSWORD=abcdefgh12345\nHTTP_PORT=8080\nNEXUS_VERSION=1.2.0\n',
    );
    expect(() => env.set('X', 'a b')).toThrow(InstallerError);
    expect(() => env.set('X', '$(rm -rf /)')).toThrow(InstallerError);
    expect(env.secrets()).toEqual(['abcdefgh12345']);
  });

  it('reads the agent result line', () => {
    expect(agentResult('log\n@@nexus-result {"status":"none"}\n')).toEqual({ status: 'none' });
    expect(agentResult('nothing')).toBeNull();
  });

  it('names backups by time and label', () => {
    expect(backupId(new Date('2026-12-13T03:15:00Z'), 'pre-update-1.2.0')).toMatch(
      /^\d{8}-\d{6}-pre-update-1-2-0$/,
    );
  });
});

describe('embedded runtime files', () => {
  it('are the deploy/runtime files (run `pnpm --filter @nexus/installer assets` after changing them)', () => {
    for (const [name, text] of Object.entries(RUNTIME_FILES))
      expect(
        readFileSync(path.join(repoRoot, 'deploy/runtime', name), 'utf8').replace(/\r\n/g, '\n'),
        name,
      ).toBe(text);
    expect(Object.keys(RUNTIME_FILES).sort()).toEqual([
      'Caddyfile',
      'compose.yaml',
      'postgres-init/20-app-role.sh',
    ]);
  });

  it('the timer runs the update every night in Dhaka time with a random delay', () => {
    const units = timerUnits('update', '/opt/nexus', '/usr/local/bin/nexus');
    expect(units.service).toContain(
      'ExecStart=/usr/local/bin/nexus update --auto --dir /opt/nexus',
    );
    expect(units.timer).toContain('OnCalendar=*-*-* 03:30:00 Asia/Dhaka');
    expect(units.timer).toContain('RandomizedDelaySec=45min');
  });
});

describe('nexus install (P9-05)', () => {
  it('validates the options of a production install', () => {
    expect(() =>
      validateInstall({ ...prodOptions(), licenseKey: undefined, domain: 'not a domain' }),
    ).toThrow(/--license-key is required[\s\S]*--domain/);
    expect(() => validateInstall({ ...devOptions(), imagesTag: undefined })).toThrow(
      /--images-tag/,
    );
  });

  it('development install: database first, core schema, schema, seed, start — the password is shown once and never stored', async () => {
    const runner = new FakeRunner(healthyDocker);
    const out = new SilentOutput();
    const r = await install({ layout: l, runner, out, checks: okChecks }, devOptions());
    expect(r.adminPassword).toBe('Xy7-secret-PW');
    expect(r.url).toMatch(/^http:\/\/localhost:\d+$/);
    const order = [
      runner.index('up -d', '--wait', 'postgres valkey'),
      runner.index('run --rm --no-deps -T migrate db-migrate.js --core-only'),
      runner.index('-T migrate'), // same call; the full one is the next migrate
      runner.calls.findIndex(
        (c, i) => i > runner.index('--core-only') && c.line.endsWith('-T migrate'),
      ),
      runner.index(' seed'),
      runner.calls.findLastIndex((c) => c.line.includes('up -d')),
    ];
    expect(order.every((n) => n >= 0)).toBe(true);
    expect(order[1]! < order[3]! && order[3]! < order[4]! && order[4]! < order[5]!).toBe(true);
    expect(runner.calls[runner.index(' seed')]!.args).toEqual(
      expect.arrayContaining([
        '-e',
        'SEED_COMPANY_NAME=Acme Properties Ltd',
        '-e',
        'SEED_COMPANY_CODE=ACME',
      ]),
    );
    expect(runner.has('login')).toBe(false);
    expect(runner.has('agent')).toBe(false);
    const env = readEnv(l);
    expect(env.get('NEXUS_ENV')).toBe('development');
    expect(env.get('NEXUS_IMAGE_ERP_API')).toBe('nexus/erp-api:local');
    expect(env.get('POSTGRES_PASSWORD')!.length).toBeGreaterThanOrEqual(24);
    expect(Buffer.from(env.get('AUTH_SECRET_KEY')!, 'base64')).toHaveLength(32);
    expect(readFileSync(l.env, 'utf8')).not.toContain('Xy7-secret-PW');
    expect(readFileSync(l.compose, 'utf8')).toBe(RUNTIME_FILES['compose.yaml']);
    expect(readState(l)).toMatchObject({ version: '1.0.0', mode: 'development', updates: [] });
  });

  it('production install: registry sign-in by stdin, signed images, license activated between core and full schema, first sync', async () => {
    const runner = new FakeRunner((c) =>
      c.line.includes('agent sync')
        ? { stdout: '@@nexus-result {"heartbeat":"active"}' }
        : healthyDocker(c),
    );
    const out = new SilentOutput();
    await install(
      {
        layout: l,
        runner,
        out,
        checks: okChecks,
        resolveImages: () => Promise.resolve(signed('a')),
      },
      prodOptions(),
    );
    const login = runner.calls[runner.index('login registry.test')]!;
    expect(login.args).toContain('--password-stdin');
    expect(login.line).not.toContain('pull-token');
    expect(login.options.input).toBe('pull-token-0123456789');
    const core = runner.index('--core-only');
    const activate = runner.index('agent activate NX-LIC-TEST-KEY');
    const full = runner.calls.findIndex((c, i) => i > core && c.line.endsWith('-T migrate'));
    expect(runner.index('pull --quiet')).toBeLessThan(core);
    expect(core).toBeLessThan(activate);
    expect(activate).toBeLessThan(full);
    expect(runner.index('agent sync')).toBeGreaterThan(full);
    const env = readEnv(l);
    expect(env.get('COMPOSE_PROFILES')).toBe('licensed');
    expect(env.get('SITE_ADDRESS')).toBe('erp.acme.com.bd');
    expect(env.get('NEXUS_IMAGE_AGENT')).toMatch(/@sha256:a{64}$/);
    expect(out.lines).toContain('ok License server answered: active');
  });

  it('a second install on one host gets its own compose project and volumes', async () => {
    const runner = new FakeRunner(healthyDocker);
    await install(
      { layout: l, runner, out: new SilentOutput(), checks: okChecks },
      { ...devOptions(), project: 'staging' },
    );
    expect(
      runner.calls
        .filter((c) => c.args.includes('--project-directory'))
        .every((c) => c.line.includes(' -p staging ')),
    ).toBe(true);
    expect(readEnv(l).get('COMPOSE_PROJECT_NAME')).toBe('staging');
    runner.calls = [];
    await update(
      { layout: l, runner, out: new SilentOutput() },
      { auto: false, version: '1.1.0', imagesTag: 'n' },
    );
    expect(runner.has('staging_files:/data:ro')).toBe(true);
    expect(() => validateInstall({ ...devOptions(), project: 'Bad Name' })).toThrow(/--project/);
  });

  it('refuses to install over an existing install and stops when a step fails', async () => {
    const runner = new FakeRunner((c) =>
      c.line.includes('--core-only')
        ? { code: 1, stderr: 'database "nexus" does not exist' }
        : healthyDocker(c),
    );
    await expect(
      install({ layout: l, runner, out: new SilentOutput(), checks: okChecks }, devOptions()),
    ).rejects.toThrow(/Core schema failed:[\s\S]*does not exist/);
    await expect(
      install({ layout: l, runner, out: new SilentOutput(), checks: okChecks }, devOptions()),
    ).rejects.toThrow(/already installed/);
  });
});

async function installed(mode: 'development' | 'production' = 'development') {
  const runner = new FakeRunner(healthyDocker);
  await install(
    {
      layout: l,
      runner,
      out: new SilentOutput(),
      resolveImages: () => Promise.resolve(signed('a')),
      checks: okChecks,
    },
    mode === 'production' ? prodOptions() : devOptions(),
  );
  return runner;
}

describe('nexus update (P9-06)', () => {
  it('applied: stop, back up while stopped, switch images, migrate, healthy', async () => {
    const runner = await installed();
    runner.calls = [];
    const r = await update(
      { layout: l, runner, out: new SilentOutput() },
      { auto: false, version: '1.1.0', imagesTag: 'next' },
    );
    expect(r).toMatchObject({ result: 'applied', from: '1.0.0', to: '1.1.0' });
    const stop = runner.index('stop api worker web agent');
    const dump = runner.index('pg_dump');
    const migrate = runner.calls.findIndex((c) => c.line.endsWith('-T migrate'));
    expect(stop).toBeLessThan(dump);
    expect(dump).toBeLessThan(migrate);
    expect(runner.has('pg_restore --list')).toBe(true);
    expect(runner.has('nexus_files:/data:ro')).toBe(true);
    expect(runner.has('nexus_license:/data:ro')).toBe(true);
    expect(runner.has('dropdb')).toBe(false);
    expect(readEnv(l).get('NEXUS_IMAGE_ERP_WEB')).toBe('nexus/erp-web:next');
    expect(readEnv(l).get('NEXUS_VERSION')).toBe('1.1.0');
    const state = readState(l);
    expect(state.version).toBe('1.1.0');
    expect(state.updates.at(-1)).toMatchObject({ result: 'applied', from: '1.0.0', to: '1.1.0' });
    const [backup] = listBackups(l);
    expect(backup).toMatchObject({ version: '1.0.0', label: 'pre-update-1.1.0' });
    expect(Object.keys(backup!.files).sort()).toEqual([
      'db.dump',
      'env',
      'files.tar.gz',
      'installer.json',
      'license.tar.gz',
    ]);
    expect(existsSync(l.lock)).toBe(false);
  });

  it('a failed health check rolls back: previous images, database restored from the backup, started again', async () => {
    const runner = await installed();
    runner.calls = [];
    let ups = 0;
    runner.on((c) => {
      if (c.line.includes('up -d')) {
        ups++;
        if (ups === 1) return { code: 1, stderr: 'container nexus-api-1 is unhealthy' };
      }
      return healthyDocker(c);
    });
    const r = await update(
      { layout: l, runner, out: new SilentOutput() },
      { auto: false, version: '1.1.0', imagesTag: 'broken' },
    );
    expect(r).toMatchObject({ result: 'rolled_back', from: '1.0.0', to: '1.1.0' });
    if (r.result === 'rolled_back') expect(r.error).toContain('unhealthy');
    const drop = runner.index('dropdb', '--force', 'nexus');
    const restore = runner.index('pg_restore', '--create', '-d postgres');
    expect(drop).toBeGreaterThan(0);
    expect(restore).toBeGreaterThan(drop);
    expect(runner.calls[restore]!.options.inputFile).toMatch(/pre-update-1-1-0[\\/]db\.dump$/);
    expect(runner.calls.findLastIndex((c) => c.line.includes('up -d'))).toBeGreaterThan(restore);
    const env = readEnv(l);
    expect(env.get('NEXUS_IMAGE_ERP_API')).toBe('nexus/erp-api:local');
    expect(env.get('NEXUS_VERSION')).toBe('1.0.0');
    const state = readState(l);
    expect(state.version).toBe('1.0.0');
    expect(state.updates.at(-1)).toMatchObject({ result: 'rolled_back', to: '1.1.0' });
  });

  it('a failed migration rolls back too; an unhealthy rollback is reported as failed', async () => {
    const runner = await installed();
    runner.on((c) => {
      if (c.line.endsWith('-T migrate')) return { code: 1, stderr: 'relation already exists' };
      if (c.line.includes('up -d')) return { code: 1, stderr: 'still unhealthy' };
      return healthyDocker(c);
    });
    const r = await update(
      { layout: l, runner, out: new SilentOutput() },
      { auto: false, version: '1.1.0', imagesTag: 'x' },
    );
    expect(r.result).toBe('failed');
    if (r.result === 'failed')
      expect(r.error).toMatch(
        /migration failed[\s\S]*Rollback: The previous version is not healthy/,
      );
  });

  it('no backup, no update: the app starts again unchanged', async () => {
    const runner = await installed();
    runner.calls = [];
    runner.on((c) =>
      c.line.includes('pg_dump') ? { code: 1, stderr: 'disk full' } : healthyDocker(c),
    );
    await expect(
      update(
        { layout: l, runner, out: new SilentOutput() },
        { auto: false, version: '1.1.0', imagesTag: 'next' },
      ),
    ).rejects.toThrow(/No update without a backup[\s\S]*disk full/);
    expect(runner.index('up -d')).toBeGreaterThan(runner.index('pg_dump'));
    expect(runner.calls.some((c) => c.line.endsWith('-T migrate'))).toBe(false);
    expect(readEnv(l).get('NEXUS_IMAGE_ERP_API')).toBe('nexus/erp-api:local');
    expect(readdirSync(l.backups)).toEqual([]);
    expect(existsSync(l.lock)).toBe(false);
  });

  it('production: asks the agent, verifies the offered digests, reports the outcome to the control plane', async () => {
    const runner = await installed('production');
    runner.calls = [];
    const offer = {
      status: 'offer',
      version: '1.1.0',
      changelog: 'Faster lists',
      imageDigests: { 'erp-api': 'sha256:b' },
    };
    let ups = 0;
    runner.on((c) => {
      if (c.line.includes('release-check'))
        return { stdout: `@@nexus-result ${JSON.stringify(offer)}` };
      if (c.line.includes('up -d') && ++ups === 1) return { code: 1, stderr: 'unhealthy' };
      return healthyDocker(c);
    });
    let asked: [string, Record<string, string>] | null = null;
    const r = await update(
      {
        layout: l,
        runner,
        out: new SilentOutput(),
        resolveImages: (v, d) => {
          asked = [v, d];
          return Promise.resolve(signed('b'));
        },
      },
      { auto: true },
    );
    expect(r.result).toBe('rolled_back');
    expect(asked).toEqual(['1.1.0', { 'erp-api': 'sha256:b' }]);
    expect(runner.has('agent release-check --current 1.0.0')).toBe(true);
    expect(runner.index('pull --quiet registry.test/nexus/erp-api@sha256:b')).toBeLessThan(
      runner.index('stop api'),
    );
    const report = runner.calls[runner.index('agent release-report 1.1.0 rolled_back')]!;
    expect(report.args).toEqual(expect.arrayContaining(['--from', '1.0.0', '--backup']));
    expect(report.args.join(' ')).toContain('--error');
    expect(readEnv(l).get('NEXUS_IMAGE_ERP_API')).toMatch(/@sha256:a{64}$/);
  });

  it('production: nothing offered → up to date without touching the app; NEXUS_AUTO_UPDATE=false skips timer runs', async () => {
    const runner = await installed('production');
    runner.calls = [];
    runner.on((c) =>
      c.line.includes('release-check') ? { stdout: '@@nexus-result {"status":"none"}' } : undefined,
    );
    expect(await update({ layout: l, runner, out: new SilentOutput() }, { auto: true })).toEqual({
      result: 'up_to_date',
    });
    expect(runner.has('stop')).toBe(false);
    runner.on((c) =>
      c.line.includes('release-check')
        ? { stdout: '@@nexus-result {"status":"refused","reason":"license suspended"}' }
        : undefined,
    );
    await expect(
      update({ layout: l, runner, out: new SilentOutput() }, { auto: false }),
    ).rejects.toThrow(/license suspended/);
    writeFileSync(
      l.env,
      readFileSync(l.env, 'utf8').replace('NEXUS_AUTO_UPDATE=true', 'NEXUS_AUTO_UPDATE=false'),
    );
    runner.calls = [];
    expect(await update({ layout: l, runner, out: new SilentOutput() }, { auto: true })).toEqual({
      result: 'skipped',
    });
    expect(runner.calls).toEqual([]);
  });

  it('one update at a time', async () => {
    const runner = await installed();
    writeFileSync(l.lock, '123');
    await expect(
      update(
        { layout: l, runner, out: new SilentOutput() },
        { auto: false, version: '1.1.0', imagesTag: 'n' },
      ),
    ).rejects.toThrow(/Another update/);
  });
});

describe('nexus cli', () => {
  const ctx = (runner = new FakeRunner(healthyDocker), out = new SilentOutput()) => {
    const printed: string[] = [];
    return { printed, c: { runner, out, print: (t: string) => printed.push(t) } };
  };

  it('prints help and refuses unknown commands', async () => {
    const { printed, c } = ctx();
    expect(await run(['help'], c)).toBe(0);
    expect(printed.join('\n')).toContain('offsite setup/test/off');
    await expect(run(['frobnicate'], c)).rejects.toThrow(/Unknown command/);
  });

  it('backup now / list, and restore only after confirmation', async () => {
    await installed();
    const { printed, c } = ctx();
    expect(await run(['backup', 'now', 'manual', '--dir', l.dir], c)).toBe(0);
    expect(await run(['backup', 'list', '--dir', l.dir], c)).toBe(0);
    const id = listBackups(l)[0]!.id;
    expect(printed.join('\n')).toContain(id);
    await expect(run(['backup', 'restore', id, '--dir', l.dir], c)).rejects.toThrow(
      /Not confirmed/,
    );
    const yes = ctx(new FakeRunner(healthyDocker), new SilentOutput({ confirm: true }));
    expect(await run(['backup', 'restore', id, '--dir', l.dir], yes.c)).toBe(0);
    expect(yes.c.runner.index('pg_restore', '--create')).toBeGreaterThan(
      yes.c.runner.index('stop api'),
    );
    expect(yes.c.runner.has('find /data -mindepth 1 -delete')).toBe(true);
  });

  it('a damaged backup is not restored', async () => {
    await installed();
    const { c } = ctx(new FakeRunner(healthyDocker), new SilentOutput({ confirm: true }));
    await run(['backup', 'now', '--dir', l.dir], c);
    const id = listBackups(l)[0]!.id;
    writeFileSync(path.join(l.backups, id, 'db.dump'), 'tampered');
    await expect(run(['backup', 'restore', id, '--dir', l.dir], c)).rejects.toThrow(
      /damaged: db\.dump/,
    );
  });

  it('support bundle hides every secret of .env', async () => {
    await installed();
    const env = readEnv(l);
    const runner = new FakeRunner((call) =>
      call.line.includes('logs')
        ? { stdout: `api | connecting with ${env.get('POSTGRES_PASSWORD')}\n` }
        : healthyDocker(call),
    );
    const { printed, c } = ctx(runner);
    expect(await run(['support-token', '--dir', l.dir], c)).toBe(0);
    const code = /NX-SUP-[0-9A-F]{8}/.exec(printed.join('\n'))![0];
    const text = readFileSync(path.join(l.support, `${code}.txt`), 'utf8');
    expect(text).toContain('connecting with ***');
    for (const s of env.secrets()) expect(text).not.toContain(s);
  });

  it('uninstall keeps the data; purge needs the domain typed', async () => {
    await installed();
    const keep = ctx(new FakeRunner(), new SilentOutput({ confirm: true }));
    expect(await run(['uninstall', '--dir', l.dir], keep.c)).toBe(0);
    expect(keep.c.runner.has('compose', 'down')).toBe(true);
    expect(keep.c.runner.has('--volumes')).toBe(false);
    expect(existsSync(l.env)).toBe(true);
    const wrong = ctx(new FakeRunner(), new SilentOutput({ ask: 'nope' }));
    await expect(run(['uninstall', '--purge', '--dir', l.dir], wrong.c)).rejects.toThrow(
      /Not confirmed/,
    );
    const purge = ctx(new FakeRunner(), new SilentOutput({ ask: 'localhost' }));
    expect(await run(['uninstall', '--purge', '--dir', l.dir], purge.c)).toBe(0);
    expect(purge.c.runner.has('down --volumes')).toBe(true);
    expect(existsSync(l.dir)).toBe(false);
  });
});

describe('host checks', () => {
  it('accept x64 and arm64 servers (images are published for both, P9-08)', async () => {
    const checks = await hostChecks(new FakeRunner(healthyDocker), {
      dir: tmpdir(),
      production: false,
      ports: [],
    });
    const cpu = checks.find((c) => c.name === 'CPU type');
    expect(['x64', 'arm64']).toContain(process.arch);
    expect(cpu).toEqual({ name: 'CPU type', status: 'ok', detail: process.arch });
  });
});

describe('performance settings (P9-09)', () => {
  const GB = 1024 ** 3;
  it('size PostgreSQL from memory and erp-api replicas from CPUs', () => {
    const t = tuningFor({ memoryBytes: 16 * GB, cpus: 8 });
    expect(t).toMatchObject({
      PG_SHARED_BUFFERS: '4096MB',
      PG_EFFECTIVE_CACHE_SIZE: '9830MB',
      PG_MAINTENANCE_WORK_MEM: '819MB',
      PG_SHM_SIZE: '1638mb',
      API_REPLICAS: '2',
      DB_HOST: 'postgres',
      DB_PORT: '5432',
    });
    const small = tuningFor({ memoryBytes: 4 * GB, cpus: 2 });
    expect(small).toMatchObject({
      PG_SHARED_BUFFERS: '1024MB',
      API_REPLICAS: '1',
      PG_SHM_SIZE: '409mb',
    });
    expect(tuningFor({ memoryBytes: 64 * GB, cpus: 16 }).PG_SHARED_BUFFERS).toBe('8192MB');
  });

  it('add only missing keys and switch the app to PgBouncer when asked', () => {
    const env = EnvFile.parse('COMPOSE_PROFILES=licensed\nPG_SHARED_BUFFERS=2GB\n');
    const added = addTuning(env, { memoryBytes: 8 * GB, cpus: 4 }, true);
    expect(added).not.toContain('PG_SHARED_BUFFERS');
    expect(env.get('PG_SHARED_BUFFERS')).toBe('2GB');
    expect(env.get('DB_HOST')).toBe('pgbouncer');
    expect(env.get('DB_PORT')).toBe('6432');
    expect(env.get('COMPOSE_PROFILES')).toBe('licensed,pgbouncer');
    expect(addTuning(env, { memoryBytes: 8 * GB, cpus: 4 }, true)).toEqual([]);
  });
});
