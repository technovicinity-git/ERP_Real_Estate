// Encryption at rest for small secrets (the TOTP secret, 06 users.mfa_secret_enc):
// AES-256-GCM with a random 96-bit IV. The record it belongs to (e.g. the user id) is bound
// as additional authenticated data, so a ciphertext copied to another row doesn't decrypt.
// Format: `v1.<iv>.<tag>.<ciphertext>` (base64url) — the version allows key rotation later.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';

/** Decodes the 32-byte key from base64 (`AUTH_SECRET_KEY`). Throws when it isn't 32 bytes. */
export function parseSecretKey(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new Error('The secret key must be 32 bytes, base64-encoded');
  return key;
}

export function sealSecret(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/** The plaintext, or throws when the value was altered, or the key or `aad` differ. */
export function openSecret(key: Buffer, sealed: string, aad: string): string {
  const [version, iv, tag, ciphertext] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || ciphertext === undefined) {
    throw new Error('Unknown sealed-secret format');
  }
  // A fixed 16-byte tag: a shortened tag must not be accepted (P9-08).
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
