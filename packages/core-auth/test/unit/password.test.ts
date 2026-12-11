import { AppError } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  assertPasswordPolicy,
  GENERATED_PASSWORD_ALPHABET,
  generatePassword,
  hashPassword,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
} from '../../src/password.js';

describe('hashPassword / verifyPassword', () => {
  it('produces an argon2id hash with the OWASP parameters, salted per call', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(a).not.toBe(b);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(await verifyPassword(stored, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(stored, 'correct horse batterY')).toBe(false);
  });

  it('a malformed stored hash never verifies (no throw)', async () => {
    expect(await verifyPassword('not-a-hash', 'whatever123')).toBe(false);
  });

  it('works with Bangla passwords', async () => {
    const stored = await hashPassword('আমার-গোপন-পাসওয়ার্ড');
    expect(await verifyPassword(stored, 'আমার-গোপন-পাসওয়ার্ড')).toBe(true);
  });
});

describe('assertPasswordPolicy', () => {
  it(`rejects fewer than ${PASSWORD_MIN_LENGTH} characters with a 07 §2 validation error`, async () => {
    expect(() => assertPasswordPolicy('short')).toThrow(AppError);
    try {
      assertPasswordPolicy('short', 'adminPassword');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ path: 'adminPassword', code: 'too_small' }],
      });
    }
    await expect(hashPassword('123456789')).rejects.toThrow(AppError);
  });

  it('counts characters, not bytes (10 Bangla characters pass)', () => {
    expect(() => assertPasswordPolicy('কখগঘঙচছজঝঞ')).not.toThrow();
  });

  it('rejects absurdly long input', () => {
    expect(() => assertPasswordPolicy('x'.repeat(257))).toThrow(AppError);
  });
});

describe('generatePassword', () => {
  it('is 20 characters from the unambiguous alphabet by default', () => {
    const p = generatePassword();
    expect(p).toHaveLength(20);
    expect([...p].every((c) => GENERATED_PASSWORD_ALPHABET.includes(c))).toBe(true);
    expect(GENERATED_PASSWORD_ALPHABET).not.toMatch(/[0O1lI]/);
  });

  it('does not repeat (1000 samples)', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => generatePassword()));
    expect(seen.size).toBe(1000);
  });

  it('refuses lengths below the policy', () => {
    expect(() => generatePassword(8)).toThrow(RangeError);
  });
});
