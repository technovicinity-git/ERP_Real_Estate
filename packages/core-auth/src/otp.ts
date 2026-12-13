// One-time codes (09 §1): the 6-digit password-reset code sent by e-mail, and MFA recovery
// codes. Both are stored only as a keyed HMAC: a 6-digit code has a small space, so a plain
// hash in a leaked table could be reversed; without the server key it can't.
import { createHmac, randomInt } from 'node:crypto';

/** `digits` random decimal digits (leading zeros kept). */
export function newNumericCode(digits = 6): string {
  let code = '';
  for (let i = 0; i < digits; i++) code += String(randomInt(10));
  return code;
}

/** Lower-case letters and digits without look-alikes (0/o, 1/l/i). */
export const RECOVERY_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** `count` recovery codes like `k7m2p-x9qrt` (10 characters, ~49 bits each). */
export function newRecoveryCodes(count = 10): string[] {
  const one = () => {
    let s = '';
    for (let i = 0; i < 10; i++)
      s += RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)];
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  };
  const codes = new Set<string>();
  while (codes.size < count) codes.add(one());
  return [...codes];
}

/** What users may type for a recovery code: case, spaces and the dash don't matter. */
export function normalizeRecoveryCode(input: string): string {
  const s = input.toLowerCase().replace(/[\s-]/g, '');
  return s.length === 10 ? `${s.slice(0, 5)}-${s.slice(5)}` : s;
}

/** HMAC-SHA256 of a code under the server key, scoped by `purpose` (hex). */
export function hmacCode(key: Buffer, purpose: string, code: string): string {
  return createHmac('sha256', key).update(`${purpose}:${code}`, 'utf8').digest('hex');
}
