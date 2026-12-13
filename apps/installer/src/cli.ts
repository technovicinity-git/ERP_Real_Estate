#!/usr/bin/env node
// `nexus` — installs, updates, backs up and checks a Nexus ERP runtime on a client server
// (docs/10 §4–§5, P9-05/06). Shipped as one Linux binary (Node single executable application).
import { realpathSync } from 'node:fs';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';

import { type Args, flag, has, parseArgs } from './args.js';
import { INSTALLER_VERSION } from './assets.generated.js';
import { createBackup, listBackups, restoreBackup } from './backup.js';
import { Docker } from './docker.js';
import { EnvFile } from './env-file.js';
import { InstallerError } from './errors.js';
import { ProcessRunner, type Runner } from './exec.js';
import { doctor, status, supportBundle } from './inspect.js';
import { DEFAULT_VERSION, install, type InstallOptions } from './install.js';
import { DEFAULT_DIR, type Layout, layout, readEnv, readState } from './layout.js';
import { ConsoleOutput, type Output } from './output.js';
import { uninstall } from './uninstall.js';
import { update } from './update.js';

export const HELP = `nexus ${INSTALLER_VERSION} — Nexus ERP server tool

Usage: nexus <command> [options]

Commands
  install                 Install the ERP on this server
  status                  Version, services, license and the latest backup
  update                  Update to the next release (backup first, automatic rollback)
  backup now [label]      Back up the database, files and license state
  backup list             List the backups
  backup restore <id>     Put a backup back (asks for confirmation)
  doctor                  Check the server and the running ERP
  support-token           Write a support bundle (secrets removed) and print its code
  uninstall [--purge]     Stop and remove the ERP (data stays unless --purge)
  version                 This tool's version

Common options
  --dir <path>            Install folder (default ${DEFAULT_DIR})
  --yes                   Answer yes to confirmations
  --json                  Machine-readable output (status, doctor, backup list)

Install options
  --license-key <key>     License key from the vendor
  --domain <name>         The ERP address, e.g. erp.example.com (DNS must point here)
  --email <address>       Administrator e-mail (also for the TLS certificate)
  --company <name>        Company name            --company-code <CODE>
  --tenant-code <code>    Short code (default: main)
  --admin-user <name>     Super admin user name (default: admin)
  --registry-user <name>  Registry pull user      --registry-token <token>
  --registry <host>       Registry (default registry.nexus-erp.com)
  --control-plane <url>   License server (default https://cp.nexus-erp.com)
  --version <x.y.z>       Release to install (default ${DEFAULT_VERSION})
  --http-port / --https-port
  --project <name>        Compose project (default nexus; a second install needs its own)
  --skip-checks  --no-install-docker  --no-timer
  --dev --images-tag <tag>  Test install with locally built images (no license, http only)

Update options
  --version <x.y.z>       A specific newer release
  --auto                  Timer run (quiet when up to date; honours NEXUS_AUTO_UPDATE=false)
  --images-tag <tag>      Development installs: locally built images
`;

export interface CliContext {
  runner: Runner;
  out: Output;
  print: (text: string) => void;
}

function number(args: Args, name: string, fallback: number): number {
  const v = flag(args, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    throw new InstallerError(`--${name} must be a port number`);
  return n;
}

function installOptions(args: Args): InstallOptions {
  const dev = has(args, 'dev');
  const registryUser = flag(args, 'registry-user');
  const registryToken = flag(args, 'registry-token') ?? process.env.NEXUS_REGISTRY_TOKEN;
  return {
    mode: dev ? 'development' : 'production',
    licenseKey: flag(args, 'license-key') ?? process.env.NEXUS_LICENSE_KEY,
    domain: flag(args, 'domain') ?? (dev ? 'localhost' : ''),
    email: flag(args, 'email') ?? (dev ? 'admin@example.com' : ''),
    version: flag(args, 'version') ?? DEFAULT_VERSION,
    registry:
      registryUser && registryToken
        ? {
            registry: flag(args, 'registry') ?? 'registry.nexus-erp.com',
            username: registryUser,
            token: registryToken,
          }
        : undefined,
    controlPlaneUrl: flag(args, 'control-plane') ?? 'https://cp.nexus-erp.com',
    imagesTag: flag(args, 'images-tag'),
    tenantCode: flag(args, 'tenant-code') ?? 'main',
    companyCode: flag(args, 'company-code') ?? 'MAIN',
    companyName: flag(args, 'company') ?? (dev ? 'Demo Company' : ''),
    adminUsername: flag(args, 'admin-user') ?? 'admin',
    adminFullName: flag(args, 'admin-name') ?? 'Administrator',
    httpPort: number(args, 'http-port', 80),
    httpsPort: number(args, 'https-port', 443),
    skipChecks: has(args, 'skip-checks'),
    installDocker: !has(args, 'no-install-docker'),
    timer: !has(args, 'no-timer'),
    project: flag(args, 'project') ?? 'nexus',
  };
}

const ICON = { ok: '✔', warn: '!', fail: '✖' } as const;

export async function run(argv: readonly string[], ctx: CliContext): Promise<number> {
  const args = parseArgs(argv);
  const l: Layout = layout(flag(args, 'dir') ?? DEFAULT_DIR);
  const json = has(args, 'json');
  const { out, print, runner } = ctx;
  switch (args.command) {
    case undefined:
    case 'help':
      print(HELP);
      return 0;
    case 'version':
      print(INSTALLER_VERSION);
      return 0;
    case 'install': {
      const r = await install({ layout: l, runner, out }, installOptions(args));
      print(`\nNexus ERP is running: ${r.url}`);
      print(`Super admin: ${r.adminUsername}`);
      if (r.adminPassword)
        print(`Password (shown once — change it at first sign-in): ${r.adminPassword}`);
      return 0;
    }
    case 'update': {
      const r = await update(
        { layout: l, runner, out },
        {
          version: flag(args, 'version'),
          auto: has(args, 'auto'),
          imagesTag: flag(args, 'images-tag'),
        },
      );
      if (json) print(JSON.stringify(r));
      return r.result === 'rolled_back' || r.result === 'failed' ? 1 : 0;
    }
    case 'status': {
      const s = await status({ layout: l, runner });
      if (json) {
        print(JSON.stringify(s, null, 2));
        return 0;
      }
      print(`Nexus ERP ${s.version} (${s.mode}) — ${s.url}`);
      for (const svc of s.services)
        print(`  ${svc.service.padEnd(10)} ${svc.state}${svc.health ? ` (${svc.health})` : ''}`);
      if (s.license)
        print(
          `License: ${s.license.state}${s.license.expiresAt ? `, until ${s.license.expiresAt.slice(0, 10)}` : ''}`,
        );
      if (s.integrity) print(`Integrity: ${s.integrity.status}`);
      print(`Last backup: ${s.lastBackup ? s.lastBackup.id : 'none'}`);
      if (s.lastUpdate)
        print(
          `Last update: ${s.lastUpdate.from} → ${s.lastUpdate.to} ${s.lastUpdate.result} (${s.lastUpdate.at})`,
        );
      return 0;
    }
    case 'doctor': {
      const checks = await doctor({ layout: l, runner });
      if (json) print(JSON.stringify(checks, null, 2));
      else for (const c of checks) print(`${ICON[c.status]} ${c.name}: ${c.detail}`);
      return checks.some((c) => c.status === 'fail') ? 1 : 0;
    }
    case 'backup': {
      const [sub, arg] = args.positional;
      if (sub === 'list') {
        const all = listBackups(l);
        if (json) print(JSON.stringify(all, null, 2));
        else if (!all.length) print('No backups yet.');
        else
          for (const b of all) {
            const mb = Object.values(b.files).reduce((s, f) => s + f.bytes, 0) / 1_048_576;
            print(`${b.id}  version ${b.version}  ${mb.toFixed(1)} MB`);
          }
        return 0;
      }
      const state = readState(l);
      const env = readEnv(l);
      const docker = Docker.of(runner, l.dir, env);
      if (sub === 'now') {
        out.step('Backing up');
        const b = await createBackup({ layout: l, docker, env, version: state.version }, arg);
        out.ok(`Backup ${b.id} in ${l.backups}`);
        return 0;
      }
      if (sub === 'restore' && arg) {
        if (!(await out.confirm(`Replace the current database and files with backup ${arg}?`)))
          throw new InstallerError('Not confirmed — nothing was changed', 'Pass --yes to confirm.');
        out.step(`Restoring ${arg}`);
        await restoreBackup({ layout: l, docker, env, version: state.version }, arg);
        await docker.must('Starting the ERP', docker.up([], 300));
        out.ok(`Backup ${arg} restored and the ERP is running`);
        return 0;
      }
      throw new InstallerError('Usage: nexus backup now [label] | list | restore <id>');
    }
    case 'support-token': {
      const r = await supportBundle({ layout: l, runner });
      print(`Support code: ${r.code}`);
      print(`Bundle (secrets removed): ${r.file} — send it to support with the code.`);
      return 0;
    }
    case 'uninstall':
      if (
        !has(args, 'purge') &&
        !(await out.confirm('Stop and remove the ERP containers (data is kept)?'))
      )
        throw new InstallerError('Not confirmed — nothing was changed', 'Pass --yes to confirm.');
      await uninstall({ layout: l, runner, out }, has(args, 'purge'));
      out.ok(
        has(args, 'purge')
          ? 'The ERP and its data were removed'
          : 'The ERP was stopped and removed; data kept',
      );
      return 0;
    default:
      throw new InstallerError(`Unknown command: ${args.command}`, 'See `nexus help`.');
  }
}

/** Secrets of an existing install, so the output never shows them. */
function secretsOf(dir: string): () => readonly string[] {
  let cached: readonly string[] | null = null;
  return () => {
    if (cached) return cached;
    try {
      cached = readEnv(layout(dir)).secrets();
    } catch {
      cached = EnvFile.empty().secrets();
    }
    return cached;
  };
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  const out = new ConsoleOutput(secretsOf(flag(args, 'dir') ?? DEFAULT_DIR), has(args, 'yes'));
  try {
    return await run(argv, {
      runner: new ProcessRunner(),
      out,
      print: (t) => process.stdout.write(`${t}\n`),
    });
  } catch (error) {
    if (error instanceof InstallerError) {
      out.error(error.message);
      if (error.hint) out.info(error.hint);
      return 2;
    }
    out.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return 3;
  }
}

const entry = process.argv[1];
const isMain = (() => {
  if (isSea()) return true; // the single executable
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) void main().then((code) => process.exit(code));
