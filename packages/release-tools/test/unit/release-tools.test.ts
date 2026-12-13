// Release tools (P9-01/P9-04): the release check, the licensing sentinels, release keys compiled
// in, the obfuscation profiles and migration folder names.
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  checkRelease,
  embedKeys,
  licensingSentinels,
  migrationsName,
  missingKeys,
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
  it('reads both key files and the console answer form', () => {
    const dir = tmp();
    const lic = pem();
    writeFileSync(
      path.join(dir, 'license-keys.json'),
      JSON.stringify({
        keys: [
          { purpose: 'license', kid: 'license-1', publicKey: lic },
          { purpose: 'package', kid: 'package-1', publicKey: pem() },
        ],
      }),
    );
    writeFileSync(path.join(dir, 'image-signing.pub'), `${pem()}\n${pem()}`);
    const keys = readReleaseKeys(dir);
    expect(keys.license).toEqual({ 'license-1': lic });
    expect(keys.image).toHaveLength(2);
    expect(missingKeys(keys)).toEqual([]);
    expect(missingKeys(readReleaseKeys(tmp()))).toEqual([
      'no license public key',
      'no image signing public key',
    ]);
  });

  it('refuses a license key that is not PEM; ignores text around PEM blocks', () => {
    expect(() => parseLicenseKeys(JSON.stringify({ k: 'not a key' }))).toThrow(/not a PEM/);
    expect(parsePemKeys(`comment\n${pem()}trailer`)).toHaveLength(1);
  });

  it('replaces only the empty key sets of the source build', () => {
    const src =
      'export const EMBEDDED_LICENSE_KEYS = {};\nexport const EMBEDDED_IMAGE_SIGNING_KEYS = [];';
    const out = embedKeys(src, { license: { k1: 'PEM1' }, image: ['PEM2'] });
    expect(out.embedded).toEqual(['license', 'image']);
    expect(out.src).toContain('EMBEDDED_LICENSE_KEYS = {"k1":"PEM1"}');
    expect(out.src).toContain('EMBEDDED_IMAGE_SIGNING_KEYS = ["PEM2"]');
    expect(embedKeys('const other = {};', { license: { k1: 'x' } }).embedded).toEqual([]);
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
