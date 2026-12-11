// TOTP (RFC 6238 over RFC 4226 HOTP) for MFA (docs/09 §1): HMAC-SHA1, 6 digits, 30-second
// steps — what every authenticator app (Google, Microsoft, Authy, 1Password) understands.
// Implemented on node:crypto; tested against the RFC 6238 vectors.
import { createHmac, randomBytes } from 'node:crypto';

import { safeEqual } from './tokens.js';

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** Decodes base32 (case-insensitive; spaces and `=` padding ignored). Throws on bad input. */
export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Invalid base32 character');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new shared secret: 20 random bytes (160 bits, RFC 4226 §4), base32. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** HOTP value for one counter (RFC 4226 §5.3, dynamic truncation). */
export function hotp(
  key: Buffer,
  counter: number,
  digits = TOTP_DIGITS,
  algorithm: 'sha1' | 'sha256' | 'sha512' = 'sha1',
): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(algorithm, key).update(message).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary =
    ((mac[offset]! & 0x7f) << 24) |
    (mac[offset + 1]! << 16) |
    (mac[offset + 2]! << 8) |
    mac[offset + 3]!;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** The 30-second step a moment falls in. */
export function totpStep(at: Date): number {
  return Math.floor(at.getTime() / 1000 / TOTP_PERIOD_SECONDS);
}

export interface VerifyTotpOptions {
  /** Steps accepted either side of now (clock drift). Default 1 = ±30 s. */
  window?: number;
  /** The last step already used: that one and earlier are refused (no replay). */
  lastStep?: number | null;
}

/**
 * The step `code` matches, or null. Checks every step in the window (no early exit), so the
 * time taken doesn't depend on which one matched.
 */
export function verifyTotp(
  secret: string,
  code: string,
  at: Date,
  options: VerifyTotpOptions = {},
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = base32Decode(secret);
  const window = options.window ?? 1;
  const now = totpStep(at);
  let matched: number | null = null;
  for (let step = now - window; step <= now + window; step++) {
    const ok = safeEqual(hotp(key, step), code);
    if (ok && matched === null && (options.lastStep == null || step > options.lastStep)) {
      matched = step;
    }
  }
  return matched;
}

/** `otpauth://` URI for the QR code (Key Uri Format, as used by authenticator apps). */
export function otpauthUri(issuer: string, account: string, secret: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
