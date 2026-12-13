#!/usr/bin/env node
// `nexus-release` (P9-01), run in CI and in image builds — never on client machines:
//   nexus-release bundle <app…> [--out release] [--no-obfuscation]   bundle (+ obfuscate)
//                [--keys-dir dir] [--require-keys]                    compile the release keys in
//   nexus-release bytecode <dir>                                       compile entries to .jsc
//   nexus-release integrity <dir…> [--key file] [--require-key]        signed file manifest (P9-02)
//   nexus-release integrity-key <dir>                                  new Ed25519 integrity key pair
//   nexus-release check <dir> [--bytecode] [--integrity]               the AC check (exit 1)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { APPS } from './apps.js';
import { bundleApp } from './bundle.js';
import { compileRelease } from './bytecode.js';
import { checkRelease, licensingSentinels } from './check.js';
import { missingKeys, newIntegrityKey, readReleaseKeys } from './keys.js';

const ROOT = path.resolve(process.env['NEXUS_ROOT'] ?? process.cwd());
const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');

async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const flag = (name: string) => rest.includes(name);
  const option = (name: string, fallback: string) => {
    const i = rest.indexOf(name);
    return i >= 0 && rest[i + 1] ? rest[i + 1]! : fallback;
  };
  const valued = new Set(['--out', '--keys-dir', '--key']);
  const args = rest.filter((a, i) => !a.startsWith('--') && !valued.has(rest[i - 1] ?? ''));
  if (command === 'bundle') {
    const apps = args.length ? args : Object.keys(APPS);
    const out = path.resolve(ROOT, option('--out', 'release'));
    const keysDir = option('--keys-dir', '');
    const keys = keysDir ? readReleaseKeys(path.resolve(ROOT, keysDir)) : undefined;
    if (flag('--require-keys')) {
      const missing = missingKeys(keys ?? {});
      if (missing.length) throw new Error(`Release keys: ${missing.join(', ')} (--keys-dir)`);
    }
    for (const app of apps) {
      const started = Date.now();
      const r = await bundleApp(app, {
        root: ROOT,
        out,
        obfuscation: flag('--no-obfuscation') ? 'off' : 'on',
        keys,
      });
      // Every app verifies licenses and its own files; the agent also image signatures.
      const want = keys
        ? Object.keys(keys).filter((k) => app === 'agent' || k === 'license' || k === 'integrity')
        : [];
      if (flag('--require-keys') && want.some((k) => !r.embedded.includes(k)))
        throw new Error(
          `${app}: the release keys did not go in (embedded: ${r.embedded.join(', ') || 'none'})`,
        );
      process.stdout.write(
        `${app}: ${r.files.join(', ')} → ${r.dir} (obfuscated ${r.obfuscated.high} high, ${r.obfuscated.medium} medium; keys: ${r.embedded.join(', ') || 'none'}; ${Math.round((Date.now() - started) / 1000)} s)\n`,
      );
    }
    return 0;
  }
  if (command === 'bytecode') {
    const dir = path.resolve(args[0] ?? '.');
    process.stdout.write(compileRelease(dir));
    return 0;
  }
  if (command === 'integrity') {
    execFileSync(
      process.execPath,
      [
        path.join(SCRIPTS, 'integrity-manifest.cjs'),
        ...args.map((a) => path.resolve(a)),
        ...rest.filter((a, i) => a.startsWith('--') || rest[i - 1] === '--key'),
      ],
      { stdio: 'inherit' },
    );
    return 0;
  }
  if (command === 'integrity-key') {
    const dir = path.resolve(args[0] ?? '.');
    const { keyFile, publicFile, kid } = newIntegrityKey(dir);
    process.stdout.write(
      `Integrity key ${kid}:\n  private: ${keyFile} (CI secret INTEGRITY_SIGNING_KEY — never commit)\n  public:  ${publicFile} (copy to deploy/release-keys/integrity.pub)\n`,
    );
    return 0;
  }
  if (command === 'check') {
    const dir = path.resolve(args[0] ?? '.');
    const issues = checkRelease(dir, {
      sentinels: licensingSentinels(path.join(ROOT, 'packages', 'licensing', 'dist')),
      requireBytecode: flag('--bytecode'),
      requireIntegrity: flag('--integrity'),
    });
    for (const i of issues) process.stderr.write(`${i.file}: ${i.problem}\n`);
    process.stdout.write(
      issues.length ? `${issues.length} problem(s)\n` : 'release check passed\n',
    );
    return issues.length ? 1 : 0;
  }
  process.stderr.write(
    'Usage: nexus-release bundle <app…> [--out dir] [--no-obfuscation] [--keys-dir dir] [--require-keys] | bytecode <dir> | integrity <dir…> [--key file] [--require-key] | integrity-key <dir> | check <dir> [--bytecode] [--integrity]\n',
  );
  return 2;
}

run(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
