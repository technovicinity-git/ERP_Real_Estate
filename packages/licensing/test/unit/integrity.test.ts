// Integrity self-check (P9-02 AC: a modified file is detected → reported + delayed read-only):
// the signed manifest, modified / missing / added files, unsigned manifests in production, the
// silent delay before read-only, and the stored package re-check.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  checkIntegrity,
  evaluateLicense,
  hashTree,
  INTEGRITY_FILES,
  INTEGRITY_JWS_TYPE,
  integrityKeyId,
  integrityKeys,
  type LicensePayload,
  overlayHash,
  PACKAGE_JWS_TYPE,
  PackageError,
  signJws,
  verifyInstalledPackage,
} from '../../src/index.js';

const pair = () => generateKeyPairSync('ed25519');
const vendor = pair();
const vendorPem = vendor.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const kid = integrityKeyId(vendorPem);
const keys = { [kid]: vendorPem };

async function release(signer = vendor.privateKey, signerKid = kid): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-integrity-'));
  writeFileSync(join(dir, 'server.js'), "require('./server.jsc');");
  writeFileSync(join(dir, 'server.jsc'), Buffer.from([1, 2, 3, 4]));
  mkdirSync(join(dir, 'migrations', 'db'), { recursive: true });
  writeFileSync(join(dir, 'migrations', 'db', '0001.sql'), 'select 1;');
  const manifest = {
    app: 'erp-api',
    version: '1.0.0',
    createdAt: '2026-12-13T00:00:00.000Z',
    files: hashTree(dir),
  };
  writeFileSync(
    join(dir, INTEGRITY_FILES.signed),
    await signJws({ alg: 'EdDSA', kid: signerKid, typ: INTEGRITY_JWS_TYPE }, manifest, (input) =>
      sign(null, input, signer),
    ),
  );
  return dir;
}

describe('checkIntegrity', () => {
  it('passes an untouched release', async () => {
    const r = checkIntegrity({ dir: await release(), keys, production: true });
    expect(r).toMatchObject({ status: 'ok', problems: [], app: 'erp-api' });
  });

  it('reports modified, missing and added code files', async () => {
    const dir = await release();
    writeFileSync(join(dir, 'server.jsc'), Buffer.from([9, 9, 9]));
    rmSync(join(dir, 'migrations', 'db', '0001.sql'));
    writeFileSync(join(dir, 'preload.js'), 'patch()');
    writeFileSync(join(dir, 'notes.txt'), 'not code: ignored');
    const r = checkIntegrity({ dir, keys, production: true });
    expect(r.status).toBe('failed');
    expect(r.problems).toEqual([
      'added: preload.js',
      'missing: migrations/db/0001.sql',
      'modified: server.jsc',
    ]);
  });

  it('refuses a manifest signed with another key, or none in production', async () => {
    const other = pair();
    const forged = await release(other.privateKey);
    expect(checkIntegrity({ dir: forged, keys, production: true }).problems).toEqual([
      'manifest: signature does not verify',
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'nexus-integrity-'));
    expect(checkIntegrity({ dir, keys, production: true }).problems).toEqual(['manifest: missing']);
    expect(checkIntegrity({ dir, keys, production: false }).status).toBe('skipped');
  });

  it('checks an unsigned manifest only outside production', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-integrity-'));
    writeFileSync(join(dir, 'a.js'), 'x');
    const manifest = { app: 'agent', version: '1.0.0', createdAt: new Date().toISOString() };
    writeFileSync(
      join(dir, INTEGRITY_FILES.unsigned),
      JSON.stringify({ ...manifest, files: hashTree(dir) }),
    );
    expect(checkIntegrity({ dir, keys, production: false }).status).toBe('ok');
    expect(checkIntegrity({ dir, keys, production: true }).problems).toEqual([
      'manifest: not signed',
    ]);
  });

  it('takes development keys from a file, never in production', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-integrity-'));
    writeFileSync(join(dir, 'integrity.pub'), vendorPem);
    expect(Object.keys(integrityKeys(false, join(dir, 'integrity.pub')))).toEqual([kid]);
    expect(integrityKeys(true, join(dir, 'integrity.pub'))).toEqual({});
  });
});

describe('delayed read-only', () => {
  const lic = {
    lid: 'lic_0123456789abcdef0123456789abcdef',
    issuedAt: '2026-12-01T00:00:00.000Z',
    notBefore: '2026-12-01T00:00:00.000Z',
    expiresAt: '2027-12-01T00:00:00.000Z',
    fingerprint: 'sha256:x',
    heartbeat: { intervalHours: 24 },
    grace: { expiryDays: 14, heartbeatDays: 14 },
  } as LicensePayload;
  const hb = { status: 'ok' as const, lid: lic.lid, nonce: 'n', serverTime: '' };
  const evaluate = (now: string, since: string | null) =>
    evaluateLicense({
      license: lic,
      heartbeat: { ...hb, serverTime: now },
      fingerprint: 'sha256:x',
      now: new Date(now),
      integrityFailedSince: since ? new Date(since) : null,
    });

  it('stays silent during the delay, then turns read-only', () => {
    expect(evaluate('2027-01-10T00:00:00Z', '2027-01-01T00:00:00Z')).toEqual({
      state: 'active',
      reasons: [],
      graceUntil: null,
    });
    expect(evaluate('2027-01-16T00:00:00Z', '2027-01-01T00:00:00Z')).toMatchObject({
      state: 'readonly',
      reasons: ['integrity_failed'],
    });
    expect(evaluate('2027-01-16T00:00:00Z', null).state).toBe('active');
  });
});

describe('verifyInstalledPackage', () => {
  const instanceId = '0190f5a2-0000-7000-8000-000000000002';
  const overlay = { packageVersion: 3, requiresRuntime: '>=1.0.0', operations: [] };
  const token = (payload: object, signer = vendor.privateKey, k = 'package-1') =>
    signJws({ alg: 'EdDSA', kid: k, typ: PACKAGE_JWS_TYPE }, payload, (input) =>
      sign(null, input, signer),
    );
  const payload = {
    kid: 'package-1',
    instanceId,
    version: 3,
    overlay,
    requiresRuntime: '>=1.0.0',
    hash: overlayHash(overlay),
    publishedAt: '2026-12-13T00:00:00.000Z',
    notes: null,
  };
  const pkgKeys = { 'package-1': vendorPem };

  it('accepts the stored token of this instance and version', async () => {
    const p = verifyInstalledPackage(await token(payload), pkgKeys, { instanceId, version: 3 });
    expect(p.overlay).toEqual(overlay);
  });

  it('refuses another version, instance or signer', async () => {
    const good = await token(payload);
    expect(() => verifyInstalledPackage(good, pkgKeys, { instanceId, version: 4 })).toThrow(
      PackageError,
    );
    expect(() =>
      verifyInstalledPackage(good, pkgKeys, {
        instanceId: '0190f5a2-0000-7000-8000-000000000009',
        version: 3,
      }),
    ).toThrow(/another instance/);
    const forged = await token(payload, pair().privateKey);
    expect(() => verifyInstalledPackage(forged, pkgKeys, { instanceId, version: 3 })).toThrow(
      /signature/,
    );
  });
});
