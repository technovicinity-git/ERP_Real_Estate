#!/usr/bin/env node
// `nexus-release` (P9-01), run in CI and in image builds — never on client machines:
//   nexus-release bundle <app…> [--out release] [--no-obfuscation]   bundle (+ obfuscate)
//                [--keys-dir dir] [--require-keys]                    compile the release keys in
//   nexus-release bytecode <dir>                                       compile entries to .jsc
//   nexus-release check <dir> [--bytecode]                             the AC check (exit 1)
import path from 'node:path';

import { APPS } from './apps.js';
import { bundleApp } from './bundle.js';
import { compileRelease } from './bytecode.js';
import { checkRelease, licensingSentinels } from './check.js';
import { missingKeys, readReleaseKeys } from './keys.js';

const ROOT = path.resolve(process.env['NEXUS_ROOT'] ?? process.cwd());

async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const flag = (name: string) => rest.includes(name);
  const option = (name: string, fallback: string) => {
    const i = rest.indexOf(name);
    return i >= 0 && rest[i + 1] ? rest[i + 1]! : fallback;
  };
  const valued = new Set(['--out', '--keys-dir']);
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
      // Every app verifies licenses; the agent also verifies image signatures.
      const want = keys ? Object.keys(keys).filter((k) => app === 'agent' || k === 'license') : [];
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
  if (command === 'check') {
    const dir = path.resolve(args[0] ?? '.');
    const issues = checkRelease(dir, {
      sentinels: licensingSentinels(path.join(ROOT, 'packages', 'licensing', 'dist')),
      requireBytecode: flag('--bytecode'),
    });
    for (const i of issues) process.stderr.write(`${i.file}: ${i.problem}\n`);
    process.stdout.write(
      issues.length ? `${issues.length} problem(s)\n` : 'release check passed\n',
    );
    return issues.length ? 1 : 0;
  }
  process.stderr.write(
    'Usage: nexus-release bundle <app…> [--out dir] [--no-obfuscation] [--keys-dir dir] [--require-keys] | bytecode <dir> | check <dir> [--bytecode]\n',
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
