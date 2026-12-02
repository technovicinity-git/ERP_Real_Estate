// Opaque tokens for sessions and CSRF (09 §1, 07 §1). The browser gets the random token;
// the database stores only its SHA-256, so a leaked sessions table can't be replayed.
// (High-entropy random tokens need no slow hash — sha256 is the standard here.)
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 32 random bytes, base64url (43 characters, cookie- and header-safe). */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time string equality (no early exit on the first differing character). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  // Compare equal-length buffers so the length check itself doesn't leak timing detail.
  if (x.length !== y.length) {
    timingSafeEqual(x, x);
    return false;
  }
  return timingSafeEqual(x, y);
}
