// Release tools (P9-01/P9-04): the release check, the licensing sentinels, release keys compiled
// in, the obfuscation profiles and migration folder names.
import { execFileSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  checkRelease,
  embedKeys,
  integrityKid,
  licensingSentinels,
  migrationsName,
  missingKeys,
  newIntegrityKey,
  obfuscate,
  parseLicenseKeys,
  parsePemKeys,
  readReleaseKeys,
} from '../../src/index.js';

const pem = () =>
  generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
const tmp = () => mkdtempSync(path.join(tmpdir(), 'nexus-release-test-'));

function release(files: Record<string, string>): string {
  const dir = tmp();
  writeFileSync(path.join(dir, 'release.json'), JSON.stringify({ entries: ['server'] }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

describe('release check', () => {
  it('passes a bytecode release with only a loader stub', () => {
    const dir = release({
      'server.js': "'use strict';require('bytenode');require('./server.jsc');",
      'server.jsc': 'binary',
      'node_modules/lib/index.ts': 'export const fine = 1;',
    });
    expect(checkRelease(dir, { sentinels: ['verifyPackage'], requireBytecode: true })).toEqual([]);
  });

  it('flags source, maps, readable licensing names and missing bytecode', () => {
    const dir = release({
      'server.js': `function verifyPackage(){}\n//# sourceMappingURL=server.js.map\n${'x'.repeat(300)}`,
      'server.js.map': '{}',
      'lib/a.ts': 'export {}',
      'lib/a.d.ts': 'export {}',
    });
    const problems = checkRelease(dir, { sentinels: ['verifyPackage'], requireBytecode: true }).map(
      (i) => `${i.file}: ${i.problem}`,
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        'lib/a.ts: TypeScript source shipped',
        'lib/a.d.ts: type declarations shipped',
        'server.js.map: source map shipped',
        'server.js: source map comment',
        'server.js: licensing identifiers readable: verifyPackage',
        'server.jsc: entry not compiled to bytecode',
        'server.js: entry still ships JavaScript source',
      ]),
    );
  });

  it('takes declared names but not wire field names as sentinels', () => {
    const dir = tmp();
    writeFileSync(
      path.join(dir, 'a.js'),
      'export function verifyPackage(p){return p.fingerprint}\nfunction fingerprint(){}\nclass LicenseError{}\nconst o={installId:1};function installId(){}',
    );
    expect(licensingSentinels(dir)).toEqual(['LicenseError', 'verifyPackage']);
  });
});

describe('release keys', () => {
  it('reads the key files and the console answer form (license and package keys)', () => {
    const dir = tmp();
    const lic = pem();
    const pkg = pem();
    const rel = pem();
    writeFileSync(
      path.join(dir, 'license-keys.json'),
      JSON.stringify({
        keys: [
          { purpose: 'license', kid: 'license-1', publicKey: lic },
          { purpose: 'package', kid: 'package-1', publicKey: pkg },
          { purpose: 'release', kid: 'release-1', publicKey: rel },
          { purpose: 'plugin', kid: 'plugin-1', publicKey: pem() },
        ],
      }),
    );
    writeFileSync(path.join(dir, 'image-signing.pub'), `${pem()}\n${pem()}`);
    writeFileSync(path.join(dir, 'integrity.pub'), pem());
    const keys = readReleaseKeys(dir);
    expect(keys.license).toEqual({ 'license-1': lic, 'package-1': pkg, 'release-1': rel });
    expect(keys.image).toHaveLength(2);
    expect(keys.integrity).toHaveLength(1);
    expect(missingKeys(keys)).toEqual([]);
    expect(missingKeys(readReleaseKeys(tmp()))).toEqual([
      'no license public key',
      'no image signing public key',
      'no integrity public key',
    ]);
    expect(missingKeys({ license: { 'license-1': lic }, image: ['x'], integrity: ['y'] })).toEqual([
      'no package public key',
      'no release public key',
    ]);
  });

  it('refuses a license key that is not PEM; ignores text around PEM blocks', () => {
    expect(() => parseLicenseKeys(JSON.stringify({ k: 'not a key' }))).toThrow(/not a PEM/);
    expect(parsePemKeys(`comment\n${pem()}trailer`)).toHaveLength(1);
  });

  it('replaces only the empty key sets of the source build', () => {
    const src =
      'export const EMBEDDED_LICENSE_KEYS = {};\nexport const EMBEDDED_IMAGE_SIGNING_KEYS = [];\nexport const EMBEDDED_INTEGRITY_KEYS = [];';
    const out = embedKeys(src, { license: { k1: 'PEM1' }, image: ['PEM2'], integrity: ['PEM3'] });
    expect(out.embedded).toEqual(['license', 'image', 'integrity']);
    expect(out.src).toContain('EMBEDDED_INTEGRITY_KEYS = ["PEM3"]');
    expect(out.src).toContain('EMBEDDED_LICENSE_KEYS = {"k1":"PEM1"}');
    expect(out.src).toContain('EMBEDDED_IMAGE_SIGNING_KEYS = ["PEM2"]');
    expect(embedKeys('const other = {};', { license: { k1: 'x' } }).embedded).toEqual([]);
  });
});

describe('integrity manifest (P9-02)', () => {
  const script = path.resolve(import.meta.dirname, '../../scripts/integrity-manifest.cjs');
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  it('signs every file with the integrity key, kid from the public key', () => {
    const keysDir = tmp();
    const { keyFile, publicFile, kid } = newIntegrityKey(keysDir);
    expect(() => newIntegrityKey(keysDir)).toThrow(/refusing to overwrite/);
    expect(kid).toBe(integrityKid(readFileSync(publicFile, 'utf8')));
    const dir = release({ 'server.js': 'loader', 'server.jsc': 'bytes', 'm/0001.sql': 'select 1' });
    expect(run(dir, '--key', keyFile)).toContain(`signed (${kid})`);
    const [h, p, s] = readFileSync(path.join(dir, 'integrity.jws'), 'utf8').trim().split('.') as [
      string,
      string,
      string,
    ];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      alg: 'EdDSA',
      kid,
      typ: 'nexus-integrity+jws',
    });
    const manifest = JSON.parse(Buffer.from(p, 'base64url').toString()) as {
      files: Record<string, string>;
    };
    expect(Object.keys(manifest.files)).toEqual([
      'm/0001.sql',
      'release.json',
      'server.js',
      'server.jsc',
    ]);
    expect(
      verify(
        null,
        Buffer.from(`${h}.${p}`),
        createPublicKey(readFileSync(publicFile)),
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
    expect(
      checkRelease(dir, { sentinels: [], requireBytecode: false, requireIntegrity: true }),
    ).toEqual([]);
  });

  it('writes an unsigned manifest without a key, and refuses that for a release', () => {
    const dir = release({ 'a.js': 'x' });
    expect(
      checkRelease(dir, { sentinels: [], requireBytecode: false, requireIntegrity: true }),
    ).toEqual([{ file: 'integrity.jws', problem: 'no integrity manifest' }]);
    expect(run(dir)).toContain('UNSIGNED');
    const manifest = JSON.parse(readFileSync(path.join(dir, 'integrity.json'), 'utf8')) as {
      files: Record<string, string>;
    };
    expect(Object.keys(manifest.files).sort()).toEqual(['a.js', 'release.json']);
    expect(manifest.files['a.js']).toMatch(/^[0-9a-f]{64}$/);
    expect(() => run(dir, '--require-key')).toThrow();
  });
});

describe('obfuscation and layout', () => {
  it('hides local names and strings of our code (esbuild renames the top level)', () => {
    const src =
      "export function check(token) { function verifyLicenseSignature(t) { return t === 'secret-marker-text'; } return verifyLicenseSignature(token); }";
    const out = obfuscate(src, 'high', 'packages/licensing/dist/x.js');
    expect(out).not.toContain('secret-marker-text');
    expect(out).not.toContain('function verifyLicenseSignature');
  });

  it('names migration folders after the package', () => {
    expect(migrationsName('@nexus/module-sales')).toBe('module-sales');
    expect(migrationsName('@nexus/db')).toBe('db');
  });
});
