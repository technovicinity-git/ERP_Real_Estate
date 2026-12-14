// `nexus install` (docs/10 §4, P9-05). Steps: check the host → install Docker if missing → write
// compose.yaml, Caddyfile, .env (generated secrets) → sign in to the registry with the install's
// pull token → pin every image by digest and check its vendor signature → pull → start
// PostgreSQL and Valkey → core schema → activate the license (the fingerprint needs the database
// identity) → full schema for the licensed modules → tenant, company and super admin (one-time
// password) → first heartbeat and the latest config package → start everything and wait for the
// health checks → daily update timer → print the address and the password.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { INSTALLER_VERSION, RUNTIME_FILES } from './assets.generated.js';
import { agentResult, Docker } from './docker.js';
import { EnvFile, secret } from './env-file.js';
import { InstallerError } from './errors.js';
import type { Runner } from './exec.js';
import {
  type ImageRefs,
  localImages,
  type RegistryAccess,
  setImages,
  signedReleaseImages,
} from './images.js';
import { type InstallState, type Layout, writeEnv, writeState } from './layout.js';
import type { Output } from './output.js';
import { failed, hostChecks } from './system.js';
import { DEFAULT_BACKUP_TIME, installTimer } from './systemd.js';
import { addTuning, type Host, thisHost } from './tuning.js';

export interface InstallOptions {
  /** development = test/demo install: local images, no license, plain http. */
  mode: 'production' | 'development';
  licenseKey?: string | undefined;
  domain: string;
  email: string;
  version: string;
  registry?: RegistryAccess | undefined;
  controlPlaneUrl: string;
  /** Development: locally built images `nexus/<image>:<tag>`. */
  imagesTag?: string | undefined;
  tenantCode: string;
  companyCode: string;
  companyName: string;
  adminUsername: string;
  adminFullName: string;
  httpPort: number;
  httpsPort: number;
  /** Route the app through PgBouncer (transaction pooling, P9-09). */
  pgbouncer?: boolean | undefined;
  skipChecks: boolean;
  installDocker: boolean;
  timer: boolean;
  /** Compose project name (default nexus): a second install on one host needs its own. */
  project: string;
  /** Where the binary keeps itself for the timer (default: where it runs from). */
  binaryPath?: string | undefined;
}

export interface InstallContext {
  layout: Layout;
  runner: Runner;
  out: Output;
  now?: () => Date;
  /** Image resolution (tests stub the registry). */
  resolveImages?: (o: InstallOptions) => Promise<ImageRefs>;
  /** Host checks (tests stub the machine they run on). */
  checks?: typeof hostChecks;
}

export interface InstallResult {
  url: string;
  adminUsername: string;
  adminPassword: string | null;
}

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const CODE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function validateInstall(o: InstallOptions): void {
  const problems: string[] = [];
  if (o.mode === 'production') {
    if (!o.licenseKey) problems.push('--license-key is required');
    if (!DOMAIN.test(o.domain))
      problems.push('--domain must be the ERP address, e.g. erp.example.com');
    if (!o.registry?.username || !o.registry.token)
      problems.push(
        '--registry-user and --registry-token are required (console → instance → Registry access)',
      );
  } else if (!o.imagesTag) problems.push('--images-tag is required for a development install');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email))
    problems.push('--email must be an e-mail address');
  if (!CODE.test(o.tenantCode)) problems.push('--tenant-code: lower-case letters, digits, - or _');
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(o.companyCode))
    problems.push('--company-code: upper-case letters and digits');
  if (!o.companyName.trim()) problems.push('--company is required');
  if (!CODE.test(o.project)) problems.push('--project: lower-case letters, digits, - or _');
  if (problems.length) throw new InstallerError(`Cannot install:\n  - ${problems.join('\n  - ')}`);
}

function writeStackFiles(l: Layout): void {
  mkdirSync(l.dir, { recursive: true, mode: 0o750 });
  // Read by the agent container (status/backup.json), mounted read-only.
  mkdirSync(l.status, { recursive: true, mode: 0o755 });
  for (const [name, text] of Object.entries(RUNTIME_FILES)) {
    const file = path.join(l.dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text, { mode: name.endsWith('.sh') ? 0o755 : 0o644 });
  }
  // The host's machine id is a license fingerprint factor (05 §3.2): erp-api and the agent see it.
  if (existsSync('/etc/machine-id')) {
    writeFileSync(
      l.override,
      [
        '# Written by the installer: the host machine id for the license fingerprint (docs/05 §3.2).',
        'services:',
        '  api:',
        '    volumes: [/etc/machine-id:/etc/machine-id:ro]',
        '  agent:',
        '    volumes: [/etc/machine-id:/etc/machine-id:ro]',
        '',
      ].join('\n'),
    );
  }
}

export function initialEnv(o: InstallOptions, images: ImageRefs, host: Host = thisHost()): EnvFile {
  const env = EnvFile.empty()
    .comment('Written by `nexus install` — keep private (secrets). Docs: 10 §3–§5.')
    .set('NEXUS_ENV', o.mode)
    .set('NEXUS_VERSION', o.version)
    .set('COMPOSE_PROJECT_NAME', o.project)
    .set('COMPOSE_PROFILES', o.mode === 'production' ? 'licensed' : '');
  setImages(env, images);
  env
    .comment('')
    .set('SITE_ADDRESS', o.mode === 'production' ? o.domain : ':80')
    .set('PRIMARY_DOMAIN', o.domain)
    .set('HTTP_PORT', String(o.httpPort))
    .set('HTTPS_PORT', String(o.httpsPort))
    .set('COOKIE_SECURE', o.mode === 'production' ? 'true' : 'false')
    .comment('')
    .set('POSTGRES_USER', 'nexus')
    .set('POSTGRES_DB', 'nexus')
    .set('POSTGRES_PASSWORD', secret())
    .set('APP_DB_PASSWORD', secret())
    .set('VALKEY_PASSWORD', secret())
    // 32 random bytes, base64: seals MFA and provider secrets (10 §3).
    .set('AUTH_SECRET_KEY', randomBytes(32).toString('base64'))
    .set('SEED_TENANT_CODE', o.tenantCode)
    .comment('')
    .set('CONTROL_PLANE_URL', o.controlPlaneUrl);
  if (o.registry) {
    env
      .set('NEXUS_REGISTRY', o.registry.registry)
      .set('REGISTRY_USERNAME', o.registry.username)
      .set('REGISTRY_TOKEN', o.registry.token);
  }
  env.set('NEXUS_AUTO_UPDATE', o.mode === 'production' ? 'true' : 'false');
  env
    .comment('')
    .comment('Nightly backups (docs/10 §6): time in Asia/Dhaka and how many to keep')
    .set('BACKUP_TIME', DEFAULT_BACKUP_TIME)
    .set('BACKUP_KEEP_DAILY', '14')
    .set('BACKUP_KEEP_WEEKLY', '8')
    .set('BACKUP_KEEP_MONTHLY', '12')
    .set('BACKUP_KEEP_PRE_UPDATE', '3');
  addTuning(env, host, o.pgbouncer ?? false);
  return env;
}

async function ensureDocker(ctx: InstallContext, o: InstallOptions): Promise<void> {
  const v = await ctx.runner.run('docker', ['version', '--format', '{{.Server.Version}}']);
  if (v.code === 0) return;
  if (process.platform !== 'linux' || !o.installDocker)
    throw new InstallerError(
      'Docker is not installed or not running',
      'Install Docker Engine 24+ with the compose plugin.',
    );
  ctx.out.step('Installing Docker (official convenience script, get.docker.com)');
  const r = await ctx.runner.run('sh', ['-c', 'curl -fsSL https://get.docker.com | sh'], {
    timeoutMs: 15 * 60_000,
  });
  if (r.code !== 0)
    throw new InstallerError(
      'Installing Docker failed',
      'Install Docker Engine manually, then run the installer again.',
    );
  ctx.out.ok('Docker installed');
}

export async function install(ctx: InstallContext, o: InstallOptions): Promise<InstallResult> {
  validateInstall(o);
  const l = ctx.layout;
  const out = ctx.out;
  if (existsSync(l.state) || existsSync(l.env))
    throw new InstallerError(
      `Nexus is already installed in ${l.dir}`,
      'Use `nexus status` or `nexus update`.',
    );
  const production = o.mode === 'production';

  out.step('Checking this server');
  await ensureDocker(ctx, o);
  const checks = await (ctx.checks ?? hostChecks)(ctx.runner, {
    dir: l.dir,
    production,
    ports: [o.httpPort, o.httpsPort], // the proxy publishes both
  });
  for (const c of checks) {
    if (c.status === 'ok') out.ok(`${c.name}: ${c.detail}`);
    else out.warn(`${c.name}: ${c.detail}`);
  }
  if (failed(checks).length && !o.skipChecks)
    throw new InstallerError(
      `The server does not meet the requirements: ${failed(checks)
        .map((c) => c.name)
        .join(', ')}`,
      'Fix them and run the installer again (docs/10 §2).',
    );

  const docker = new Docker(ctx.runner, l.dir, o.project);
  let images: ImageRefs;
  if (production) {
    const access = o.registry!;
    out.step(`Signing in to the registry ${access.registry}`);
    await docker.must(
      'Registry sign-in',
      docker.docker(['login', access.registry, '-u', access.username, '--password-stdin'], {
        input: access.token,
      }),
    );
    out.step(`Checking the vendor signatures of release ${o.version}`);
    images = await (
      ctx.resolveImages ??
      ((x) => signedReleaseImages({ access: x.registry!, version: x.version, production: true }))
    )(o);
    out.ok('All images are signed by the vendor');
  } else {
    images = localImages(o.imagesTag!);
  }

  out.step(`Writing the stack to ${l.dir}`);
  writeStackFiles(l);
  const env = initialEnv(o, images);
  writeEnv(l, env);
  out.ok('compose.yaml, Caddyfile and .env (generated secrets) written');

  if (production) {
    out.step('Downloading the images');
    await docker.must(
      'Image download',
      docker.compose(['pull', '--quiet'], { timeoutMs: 30 * 60_000 }),
    );
  }

  out.step('Starting the database');
  await docker.must('Starting PostgreSQL and Valkey', docker.up(['postgres', 'valkey'], 180));
  await docker.must('Core schema', docker.runJob('migrate', ['db-migrate.js', '--core-only']));

  if (production) {
    out.step('Activating the license');
    await docker.must('License activation', docker.runJob('agent', ['activate', o.licenseKey!]));
    out.ok('License activated for this server');
  }

  out.step('Creating the database schema');
  await docker.must('Schema migration', docker.runJob('migrate'));
  const seeded = await docker.must(
    'Creating the company and the super admin',
    docker.runJob('seed', [], {
      SEED_TENANT_NAME: o.companyName,
      SEED_COMPANY_CODE: o.companyCode,
      SEED_COMPANY_NAME: o.companyName,
      SEED_ADMIN_USERNAME: o.adminUsername,
      SEED_ADMIN_FULL_NAME: o.adminFullName,
      SEED_ADMIN_EMAIL: o.email,
    }),
  );
  const adminPassword = /Admin password \(shown once\): (\S+)/.exec(seeded.stdout)?.[1] ?? null;

  if (production) {
    out.step('First heartbeat and the latest configuration package');
    const sync = await docker.runJob('agent', ['sync']);
    if (sync.code === 0)
      out.ok(
        `License server answered: ${agentResult<{ heartbeat: string }>(sync.stdout)?.heartbeat ?? 'ok'}`,
      );
    else out.warn('The license server could not be reached now; the agent keeps trying.');
  }

  out.step('Starting the ERP');
  await docker.must('Starting the services', docker.up([], 300));
  out.ok('All services are healthy');

  const state: InstallState = {
    version: o.version,
    mode: o.mode,
    installedAt: (ctx.now ?? (() => new Date()))().toISOString(),
    domain: o.domain,
    images,
    updates: [],
  };
  writeState(l, state);

  if (production && o.timer) {
    out.step('Nightly backup and update check');
    for (const name of ['backup', 'update'] as const) {
      const timer = await installTimer(ctx.runner, name, { dir: l.dir, binary: o.binaryPath });
      if (timer.ok) out.ok(timer.detail);
      else out.warn(timer.detail);
    }
  }

  const url = production ? `https://${o.domain}` : `http://localhost:${o.httpPort}`;
  return { url, adminUsername: o.adminUsername, adminPassword };
}

export const DEFAULT_VERSION = INSTALLER_VERSION;
