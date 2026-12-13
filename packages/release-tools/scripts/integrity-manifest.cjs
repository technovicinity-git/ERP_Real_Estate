/* global require, process, Buffer */
/* eslint-disable @typescript-eslint/no-require-imports -- a plain CommonJS script by design */
// Integrity manifest of a release (docs/05 §6; P9-02), standalone so it runs in the runtime image
// right after the bytecode compile (the last change to the files):
//   node integrity-manifest.cjs <release-dir>… [--key <ed25519 private key PEM>] [--require-key]
// Hashes every file (SHA-256), writes `integrity.jws` signed with the vendor's integrity key
// (EdDSA, kid `integrity-<12 hex of the public key>`), or `integrity.json` unsigned when no key
// is given (local builds; production refuses it). Must match packages/licensing/src/integrity.ts.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SIGNED = 'integrity.jws';
const UNSIGNED = 'integrity.json';

function walk(dir, base, out) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function hashTree(dir) {
  const files = {};
  for (const rel of walk(dir, dir, []).sort()) {
    if (rel === SIGNED || rel === UNSIGNED) continue;
    files[rel] = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(dir, rel)))
      .digest('hex');
  }
  return files;
}

const b64u = (b) => Buffer.from(b).toString('base64url');

function main(argv) {
  const keyAt = argv.indexOf('--key');
  const keyFile = keyAt >= 0 ? argv[keyAt + 1] : null;
  const requireKey = argv.includes('--require-key');
  const dirs = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--key');
  let privateKey = null;
  if (keyFile && fs.existsSync(keyFile) && fs.statSync(keyFile).size > 0)
    privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile));
  if (!privateKey && requireKey)
    throw new Error('No integrity signing key (--key) for a release build');
  let kid = null;
  if (privateKey) {
    if (privateKey.asymmetricKeyType !== 'ed25519')
      throw new Error('The integrity key must be Ed25519');
    const der = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    kid = `integrity-${crypto.createHash('sha256').update(der).digest('hex').slice(0, 12)}`;
  }
  for (const dir of dirs) {
    const release = JSON.parse(fs.readFileSync(path.join(dir, 'release.json'), 'utf8'));
    for (const old of [SIGNED, UNSIGNED]) fs.rmSync(path.join(dir, old), { force: true });
    const manifest = {
      app: release.app,
      version: release.version || '0.0.0',
      createdAt: new Date().toISOString(),
      files: hashTree(dir),
    };
    if (privateKey) {
      const input = `${b64u(JSON.stringify({ alg: 'EdDSA', kid, typ: 'nexus-integrity+jws' }))}.${b64u(JSON.stringify(manifest))}`;
      const signature = crypto.sign(null, Buffer.from(input, 'ascii'), privateKey);
      fs.writeFileSync(path.join(dir, SIGNED), `${input}.${b64u(signature)}\n`);
    } else {
      fs.writeFileSync(path.join(dir, UNSIGNED), `${JSON.stringify(manifest)}\n`);
    }
    process.stdout.write(
      `${release.app}: ${Object.keys(manifest.files).length} files, ${privateKey ? `signed (${kid})` : 'UNSIGNED'}\n`,
    );
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
