// Native packages for the image's CPU (docs/10 §3.1; P9-08 ARM images). The JavaScript is built
// once on the build machine's CPU; the few native packages it ships are then swapped for the
// target CPU's build:
//   node retarget-natives.cjs <node_modules dir> <docker TARGETARCH: amd64 | arm64>
// It finds every package named `…-linux-<build cpu>…` (pnpm layout `.pnpm/<name>@<version>` or a
// plain `node_modules/<name>`), installs the same version of `…-linux-<target cpu>…` with npm for
// the target platform into the top-level node_modules (Node finds it there from any package), and
// removes the build CPU's copy and any link to it. Today that is sharp and its libvips (erp-web's
// image optimiser); argon2 in the API bundles is installed per CPU by `npm install --cpu`.
/* global require, process, console */
/* eslint-disable @typescript-eslint/no-require-imports -- a plain CommonJS script by design */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CPU = { amd64: 'x64', arm64: 'arm64' };

function main() {
  const [modules, targetArch] = process.argv.slice(2);
  const target = CPU[targetArch];
  if (!modules || !target)
    throw new Error('usage: retarget-natives.cjs <node_modules> <amd64|arm64>');
  const build = process.arch;
  if (build === target) return console.log(`natives: already ${target}`);

  const marker = `-linux-${build}`;
  const found = new Map(); // package name → { version, dirs to remove }
  const pnpm = path.join(modules, '.pnpm');
  if (fs.existsSync(pnpm))
    for (const entry of fs.readdirSync(pnpm)) {
      const at = entry.lastIndexOf('@');
      if (at <= 0 || !entry.slice(0, at).includes(marker)) continue;
      const name = entry.slice(0, at).replace('+', '/');
      found.set(name, { version: entry.slice(at + 1), dirs: [path.join(pnpm, entry)] });
    }
  for (const scope of fs.existsSync(modules) ? fs.readdirSync(modules) : []) {
    const scoped = scope.startsWith('@') ? fs.readdirSync(path.join(modules, scope)) : [null];
    for (const pkg of scoped) {
      const dir = pkg ? path.join(modules, scope, pkg) : path.join(modules, scope);
      const name = pkg ? `${scope}/${pkg}` : scope;
      if (!name.includes(marker) || found.has(name)) continue;
      const version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
      found.set(name, { version, dirs: [dir] });
    }
  }
  if (!found.size) return console.log('natives: none');

  const specs = [...found].map(
    ([name, { version }]) => `${name.replace(marker, `-linux-${target}`)}@${version}`,
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'natives-'));
  execFileSync(
    'npm',
    [
      'install',
      '--no-save',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      // A package named on the command line is checked against this machine's CPU, not --cpu
      // (which only picks optional dependencies): --force installs the exact versions anyway.
      '--force',
      '--os=linux',
      `--cpu=${target}`,
      '--libc=glibc',
      '--prefix',
      tmp,
      ...specs,
    ],
    { stdio: 'inherit' },
  );
  for (const [name, { dirs }] of found) {
    const next = name.replace(marker, `-linux-${target}`);
    const to = path.join(modules, next);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(path.join(tmp, 'node_modules', next), to, { recursive: true });
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  }
  removeDanglingLinks(modules);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`natives: ${specs.join(', ')}`);
}

/** Links left pointing at a removed package (pnpm's per-package node_modules). */
function removeDanglingLinks(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      if (!fs.existsSync(full)) fs.rmSync(full, { force: true });
    } else if (entry.isDirectory()) removeDanglingLinks(full);
  }
}

main();
