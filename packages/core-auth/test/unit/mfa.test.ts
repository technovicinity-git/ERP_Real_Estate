import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  hmacCode,
  newNumericCode,
  newRecoveryCodes,
  normalizeRecoveryCode,
  RECOVERY_CODE_ALPHABET,
} from '../../src/otp.js';
import { openSecret, parseSecretKey, sealSecret } from '../../src/secret-box.js';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  otpauthUri,
  totpStep,
  verifyTotp,
} from '../../src/totp.js';

const RFC_KEY = Buffer.from('12345678901234567890', 'ascii');

describe('HOTP / TOTP', () => {
  it('matches the RFC 4226 appendix D values', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    expect(expected.map((_, counter) => hotp(RFC_KEY, counter))).toEqual(expected);
  });

  it('matches the RFC 6238 appendix B values (SHA-1, 8 digits)', () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1_111_111_109, '07081804'],
      [1_111_111_111, '14050471'],
      [1_234_567_890, '89005924'],
      [2_000_000_000, '69279037'],
      [20_000_000_000, '65353130'],
    ];
    for (const [seconds, code] of vectors) {
      expect(hotp(RFC_KEY, totpStep(new Date(seconds * 1000)), 8)).toBe(code);
    }
  });

  it('base32 round-trips, ignores case/spaces/padding and rejects other characters', () => {
    const bytes = randomBytes(20);
    const text = base32Encode(bytes);
    expect(text).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(text)).toEqual(bytes);
    expect(base32Decode(` ${text.toLowerCase().replace(/(.{4})/g, '$1 ')}==`)).toEqual(bytes);
    expect(base32Encode(RFC_KEY)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(() => base32Decode('ABC1')).toThrow();
  });

  it('generates 160-bit secrets, never repeated', () => {
    const secrets = new Set(Array.from({ length: 200 }, generateTotpSecret));
    expect(secrets.size).toBe(200);
    for (const s of secrets) expect(base32Decode(s)).toHaveLength(20);
  });

  it('accepts the current code and one step either side, nothing further', () => {
    const secret = generateTotpSecret();
    const key = base32Decode(secret);
    const at = new Date('2026-12-02T10:00:15Z');
    const step = totpStep(at);
    expect(verifyTotp(secret, hotp(key, step), at)).toBe(step);
    expect(verifyTotp(secret, hotp(key, step - 1), at)).toBe(step - 1);
    expect(verifyTotp(secret, hotp(key, step + 1), at)).toBe(step + 1);
    expect(verifyTotp(secret, hotp(key, step - 2), at)).toBeNull();
    expect(verifyTotp(secret, hotp(key, step + 2), at)).toBeNull();
    expect(verifyTotp(secret, hotp(key, step), at, { window: 0 })).toBe(step);
    expect(verifyTotp(secret, hotp(key, step - 1), at, { window: 0 })).toBeNull();
  });

  it('refuses a step already used (replay) and anything that is not 6 digits', () => {
    const secret = generateTotpSecret();
    const key = base32Decode(secret);
    const at = new Date('2026-12-02T10:00:15Z');
    const step = totpStep(at);
    expect(verifyTotp(secret, hotp(key, step), at, { lastStep: step })).toBeNull();
    expect(verifyTotp(secret, hotp(key, step - 1), at, { lastStep: step - 1 })).toBeNull();
    expect(verifyTotp(secret, hotp(key, step + 1), at, { lastStep: step })).toBe(step + 1);
    for (const bad of ['', '12345', '1234567', 'abcdef', ' 123456']) {
      expect(verifyTotp(secret, bad, at)).toBeNull();
    }
  });

  it('builds an otpauth URI that authenticator apps read', () => {
    const uri = new URL(otpauthUri('Nexus ERP', 'admin@demo.local', 'JBSWY3DPEHPK3PXP'));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Nexus ERP:admin@demo.local');
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      issuer: 'Nexus ERP',
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
  });
});

describe('secret box', () => {
  const key = randomBytes(32);

  it('round-trips, with a fresh IV each time', () => {
    const a = sealSecret(key, 'JBSWY3DPEHPK3PXP', 'user-1');
    const b = sealSecret(key, 'JBSWY3DPEHPK3PXP', 'user-1');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\./);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(openSecret(key, a, 'user-1')).toBe('JBSWY3DPEHPK3PXP');
  });

  it('fails for another record, another key, or an altered value', () => {
    const sealed = sealSecret(key, 'secret', 'user-1');
    expect(() => openSecret(key, sealed, 'user-2')).toThrow();
    expect(() => openSecret(randomBytes(32), sealed, 'user-1')).toThrow();
    const parts = sealed.split('.');
    const ct = Buffer.from(parts[3]!, 'base64url');
    ct[0] = ct[0]! ^ 1;
    parts[3] = ct.toString('base64url');
    expect(() => openSecret(key, parts.join('.'), 'user-1')).toThrow();
    expect(() => openSecret(key, 'v2.a.b.c', 'user-1')).toThrow('format');
  });

  it('parses a 32-byte base64 key and rejects other lengths', () => {
    expect(parseSecretKey(key.toString('base64'))).toEqual(key);
    expect(() => parseSecretKey(randomBytes(16).toString('base64'))).toThrow('32 bytes');
  });
});

describe('one-time codes', () => {
  it('numeric codes have exactly 6 digits, leading zeros included', () => {
    const codes = Array.from({ length: 2000 }, () => newNumericCode());
    for (const c of codes) expect(c).toMatch(/^\d{6}$/);
    expect(codes.some((c) => c.startsWith('0'))).toBe(true);
  });

  it('recovery codes: 10 distinct, xxxxx-xxxxx, no look-alike characters', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
      for (const ch of c.replace('-', '')) expect(RECOVERY_CODE_ALPHABET).toContain(ch);
    }
    expect(RECOVERY_CODE_ALPHABET).not.toMatch(/[01ilo]/);
  });

  it('recovery code input ignores case, spaces and the dash', () => {
    expect(normalizeRecoveryCode(' K7M2P X9QRT ')).toBe('k7m2p-x9qrt');
    expect(normalizeRecoveryCode('k7m2px9qrt')).toBe('k7m2p-x9qrt');
    expect(normalizeRecoveryCode('short')).toBe('short');
  });

  it('HMAC depends on key, purpose and code', () => {
    const key = randomBytes(32);
    const h = hmacCode(key, 'reset', '123456');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hmacCode(key, 'reset', '123456')).toBe(h);
    expect(hmacCode(key, 'recovery', '123456')).not.toBe(h);
    expect(hmacCode(randomBytes(32), 'reset', '123456')).not.toBe(h);
    expect(hmacCode(key, 'reset', '123457')).not.toBe(h);
  });
});
