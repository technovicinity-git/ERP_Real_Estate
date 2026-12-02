// @nexus/core-auth — Auth, sessions, RBAC evaluator
export {
  afterFailure,
  DEFAULT_LOCKOUT,
  isLocked,
  type LockoutPolicy,
  retryAfterSeconds,
} from './lockout.js';
export {
  hmacCode,
  newNumericCode,
  newRecoveryCodes,
  normalizeRecoveryCode,
  RECOVERY_CODE_ALPHABET,
} from './otp.js';
export {
  ARGON2_OPTIONS,
  assertPasswordPolicy,
  GENERATED_PASSWORD_ALPHABET,
  generatePassword,
  hashPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
} from './password.js';
export { openSecret, parseSecretKey, sealSecret } from './secret-box.js';
export { hashToken, newToken, safeEqual } from './tokens.js';
export {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  otpauthUri,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
  totpStep,
  verifyTotp,
  type VerifyTotpOptions,
} from './totp.js';
