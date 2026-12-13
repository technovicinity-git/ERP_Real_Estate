// Password hashing and policy (docs/09 §1): argon2id, minimum 10 characters.
// Parameters follow the OWASP Password Storage Cheat Sheet's argon2id baseline
// (m = 19 MiB, t = 2, p = 1). They are encoded in each hash, so raising them later only
// affects new hashes; old ones keep verifying (and can be re-hashed at login).
import { randomInt } from 'node:crypto';

import { AppError } from '@nexus/contracts';
import { type Algorithm, hash, verify } from '@node-rs/argon2';

/** `Algorithm.Argon2id` — a const enum, which `verbatimModuleSyntax` can't read at runtime. */
const ARGON2ID = 2 as Algorithm.Argon2id;

export const PASSWORD_MIN_LENGTH = 10;
/** Longer inputs are rejected so hashing time can't be abused. */
export const PASSWORD_MAX_LENGTH = 256;

export const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456, // KiB = 19 MiB
  timeCost: 2,
  parallelism: 1,
} as const;

/** Throws VALIDATION_FAILED (07 §2) when the password breaks the policy. */
export function assertPasswordPolicy(password: string, path = 'password'): void {
  const length = [...password].length; // code points, so Bangla characters count once
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
    throw new AppError('VALIDATION_FAILED', 'Password does not meet the policy', {
      details: [
        {
          path,
          code: length < PASSWORD_MIN_LENGTH ? 'too_small' : 'too_big',
          message:
            length < PASSWORD_MIN_LENGTH
              ? `Use at least ${PASSWORD_MIN_LENGTH} characters`
              : `Use at most ${PASSWORD_MAX_LENGTH} characters`,
        },
      ],
    });
  }
}

/** argon2id PHC string (`$argon2id$v=19$m=19456,t=2,p=1$…`). Applies the policy first. */
export async function hashPassword(password: string): Promise<string> {
  assertPasswordPolicy(password);
  return hash(password, ARGON2_OPTIONS);
}

/** Constant-time check of `password` against a stored hash; false for a malformed hash. */
export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (password.length > PASSWORD_MAX_LENGTH * 4) return false;
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

/** No look-alike characters (0/O, 1/l/I), so a printed password can be typed back. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%*-_+=';

/** Random password from a CSPRNG (`crypto.randomInt`), e.g. for a first login. */
export function generatePassword(length = 20): string {
  if (length < PASSWORD_MIN_LENGTH)
    throw new RangeError('Generated passwords must meet the policy');
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export const GENERATED_PASSWORD_ALPHABET = ALPHABET;
