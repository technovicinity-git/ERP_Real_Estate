// Runtime licensing (P3-05 AC: expired → read-only after grace; clock rollback handled): the
// pure evaluation, trusted time, and the service reading only signed files.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  evaluateLicense,
  fingerprint,
  HEARTBEAT_JWS_TYPE,
  type HeartbeatAnswer,
  LICENSE_JWS_TYPE,
  type LicensePayload,
  type LicenseStore,
  RuntimeLicense,
  signJws,
  STATE_FILES,
  trustedNow,
} from '../../src/index.js';

const FP = fingerprint({
  installId: 'inst_1',
  machineId: 'machine-1',
  dbIdentity: 'db-1',
  domain: 'erp.abc.test',
});

const license = (over: Partial<LicensePayload> = {}): LicensePayload => ({
  lid: 'lic_0123456789abcdef0123456789abcdef',
  kid: 'lic-1',
  clientId: '0190f5a2-0000-7000-8000-000000000001',
  clientName: 'ABC',
  instanceId: '0190f5a2-0000-7000-8000-000000000002',
  installId: 'inst_1',
  fingerprint: FP,
  agentPublicKey: 'pem',
  edition: 'standard',
  modules: ['core_admin', 'reports', 'accounting'],
  features: ['accounting.budgets'],
  disabledItems: [],
  disabledFeatureData: {},
  limits: { namedUsers: 10, companies: 1, branches: 3 },
  issuedAt: '2026-12-01T00:00:00.000Z',
  notBefore: '2026-12-01T00:00:00.000Z',
  expiresAt: '2027-12-01T00:00:00.000Z',
  heartbeat: { intervalHours: 24 },
  grace: { expiryDays: 14, heartbeatDays: 14 },
  channel: 'stable',
  watermark: 'wm_x',
  ...over,
});
const answer = (serverTime: string, status: HeartbeatAnswer['status'] = 'ok'): HeartbeatAnswer => ({
  status,
  lid: license().lid,
  nonce: 'n',
  serverTime,
});
const at = (iso: string) => new Date(iso);

describe('evaluateLicense', () => {
  it('is active with a fresh heartbeat', () => {
    const e = evaluateLicense({
      license: license(),
      heartbeat: answer('2027-01-10T00:00:00Z'),
      fingerprint: FP,
      now: at('2027-01-10T12:00:00Z'),
    });
    expect(e).toEqual({ state: 'active', reasons: [], graceUntil: null });
  });

  it('expired: grace for expiryDays, then read-only', () => {
    const hb = (d: string) => answer(d);
    const inGrace = evaluateLicense({
      license: license(),
      heartbeat: hb('2027-12-05T00:00:00Z'),
      fingerprint: FP,
      now: at('2027-12-05T06:00:00Z'),
    });
    expect(inGrace.state).toBe('grace');
    expect(inGrace.reasons).toContain('expired');
    expect(inGrace.graceUntil?.toISOString()).toBe('2027-12-15T00:00:00.000Z');
    const after = evaluateLicense({
      license: license(),
      heartbeat: hb('2027-12-15T12:00:00Z'),
      fingerprint: FP,
      now: at('2027-12-15T13:00:00Z'),
    });
    expect(after).toMatchObject({ state: 'readonly', reasons: ['expired'] });
  });

  it('no heartbeat: overdue after two intervals (grace), read-only after heartbeatDays', () => {
    const last = answer('2027-01-01T00:00:00Z');
    expect(
      evaluateLicense({
        license: license(),
        heartbeat: last,
        fingerprint: FP,
        now: at('2027-01-02T23:00:00Z'),
      }).state,
    ).toBe('active');
    expect(
      evaluateLicense({
        license: license(),
        heartbeat: last,
        fingerprint: FP,
        now: at('2027-01-03T01:00:00Z'),
      }),
    ).toMatchObject({ state: 'grace', reasons: ['heartbeat_overdue'] });
    expect(
      evaluateLicense({
        license: license(),
        heartbeat: last,
        fingerprint: FP,
        now: at('2027-01-15T01:00:00Z'),
      }),
    ).toMatchObject({ state: 'readonly', reasons: ['heartbeat_overdue'] });
  });

  it('revoked → read-only at once; another machine → grace then read-only', () => {
    expect(
      evaluateLicense({
        license: license(),
        heartbeat: answer('2027-01-10T00:00:00Z', 'revoked'),
        fingerprint: FP,
        now: at('2027-01-10T01:00:00Z'),
      }).state,
    ).toBe('readonly');
    const moved = evaluateLicense({
      license: license(),
      heartbeat: answer('2027-01-10T00:00:00Z'),
      fingerprint: 'sha256:other',
      now: at('2027-01-10T01:00:00Z'),
    });
    expect(moved).toMatchObject({ state: 'grace', reasons: ['fingerprint_mismatch'] });
    expect(
      evaluateLicense({
        license: license({ fingerprint: null }),
        heartbeat: null,
        fingerprint: FP,
        now: at('2026-12-20T00:00:00Z'),
      }).state,
    ).toBe('readonly');
  });

  it('a license from the future is invalid', () => {
    expect(
      evaluateLicense({
        license: license({ notBefore: '2028-01-01T00:00:00Z' }),
        heartbeat: null,
        fingerprint: FP,
        now: at('2027-01-01T00:00:00Z'),
      }).state,
    ).toBe('invalid');
  });
});

describe('trusted time', () => {
  it('ignores a system clock moved back beyond the tolerance', () => {
    const r = trustedNow(at('2027-01-01T00:00:00Z'), [at('2027-06-01T00:00:00Z'), null]);
    expect(r).toEqual({ now: at('2027-06-01T00:00:00Z'), rolledBack: true });
    expect(trustedNow(at('2027-06-01T00:03:00Z'), [at('2027-06-01T00:05:00Z')]).rolledBack).toBe(
      false,
    );
  });
});

describe('RuntimeLicense', () => {
  const keys = generateKeyPairSync('ed25519');
  const keySet = { 'lic-1': keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  const signer = (input: Buffer) => sign(null, input, keys.privateKey);

  function memoryStore(): LicenseStore & { seen: Date | null } {
    return {
      seen: null,
      dbIdentity: () => Promise.resolve('db-1'),
      maxSeen() {
        return Promise.resolve(this.seen);
      },
      recordSeen(d: Date) {
        if (!this.seen || d > this.seen) this.seen = d;
        return Promise.resolve();
      },
    };
  }

  async function stateDir(lic: LicensePayload | null, hb: HeartbeatAnswer | null) {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-lic-'));
    writeFileSync(join(dir, STATE_FILES.installId), 'inst_1\n');
    if (lic)
      writeFileSync(
        join(dir, STATE_FILES.license),
        await signJws({ alg: 'EdDSA', kid: 'lic-1', typ: LICENSE_JWS_TYPE }, lic, signer),
      );
    if (hb)
      writeFileSync(
        join(dir, STATE_FILES.heartbeat),
        await signJws({ alg: 'EdDSA', kid: 'lic-1', typ: HEARTBEAT_JWS_TYPE }, hb, signer),
      );
    return dir;
  }

  const opts = (dir: string, store: LicenseStore, now: string, production = true) => ({
    stateDir: dir,
    keys: keySet,
    domain: 'erp.abc.test',
    production,
    store,
    machineId: 'machine-1',
    now: () => at(now),
  });

  it('licensed: modules, limits and a write guard that follows the state', async () => {
    const dir = await stateDir(license(), answer('2027-01-10T00:00:00Z'));
    const lic = await RuntimeLicense.load(opts(dir, memoryStore(), '2027-01-10T01:00:00Z'));
    expect(lic.status()).toMatchObject({ mode: 'licensed', state: 'active' });
    expect(lic.hasModule('accounting')).toBe(true);
    expect(lic.hasModule('hr_payroll')).toBe(false);
    expect(lic.limit('namedUsers')).toBe(10);
    expect(lic.enabled()?.features).toEqual(['accounting.budgets']);
    expect(() => lic.assertActive('write')).not.toThrow();

    const expired = await RuntimeLicense.load(opts(dir, memoryStore(), '2028-01-01T00:00:00Z'));
    expect(expired.status().state).toBe('readonly');
    expect(() => expired.assertActive('read')).not.toThrow();
    expect(() => expired.assertActive('write')).toThrow(/read-only/);
  });

  it('a hand-edited license or heartbeat file does not count', async () => {
    const dir = await stateDir(license(), null);
    writeFileSync(join(dir, STATE_FILES.license), 'eyJhbGciOiJFZERTQSJ9.e30.AAAA');
    const lic = await RuntimeLicense.load(opts(dir, memoryStore(), '2027-01-10T01:00:00Z'));
    expect(lic.status()).toMatchObject({ state: 'invalid', reasons: ['bad_signature'] });
    expect(() => lic.assertActive('read')).toThrow();
  });

  it('remembers the latest time seen: turning the clock back does not revive an expired license', async () => {
    const dir = await stateDir(license(), answer('2027-12-20T00:00:00Z'));
    const store = memoryStore();
    await RuntimeLicense.load(opts(dir, store, '2027-12-20T01:00:00Z'));
    const rolled = await RuntimeLicense.load(opts(dir, store, '2027-06-01T00:00:00Z'));
    const s = rolled.status();
    expect(s.state).toBe('readonly');
    expect(s.reasons).toEqual(expect.arrayContaining(['expired', 'clock_rollback']));
  });

  it('dev mode without a license outside production; production refuses', async () => {
    const dir = await stateDir(null, null);
    const dev = await RuntimeLicense.load(opts(dir, memoryStore(), '2027-01-01T00:00:00Z', false));
    expect(dev.status()).toMatchObject({ mode: 'dev', state: 'active' });
    expect(dev.enabled()).toBeNull();
    expect(dev.hasModule('anything')).toBe(true);
    const prod = await RuntimeLicense.load(opts(dir, memoryStore(), '2027-01-01T00:00:00Z', true));
    expect(prod.status()).toMatchObject({ state: 'invalid', reasons: ['missing'] });
  });
});
