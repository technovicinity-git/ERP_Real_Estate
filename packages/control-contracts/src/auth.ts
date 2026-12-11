// Vendor authentication (docs/04 §7, 07 §5, P3-01). MFA is mandatory: the password step never
// signs in by itself — it answers `mfa` (enter a code) or `enroll` (set up the authenticator
// first). Cookies are separate from the runtime's, so both can be open in one browser.
import {
  ChangePasswordRequestSchema,
  MfaEnableRequestSchema,
  MfaSetupResponseSchema,
  MfaVerifyRequestSchema,
  RecoveryCodesResponseSchema,
  RegenerateRecoveryCodesRequestSchema,
} from '@nexus/contracts';
import { z } from 'zod';

import { VENDOR_ROLES } from './permissions.js';

export const CP_SESSION_COOKIE = 'cp_session';
export const CP_CSRF_COOKIE = 'cp_csrf';
export { CSRF_HEADER } from '@nexus/contracts';

export const VendorLoginRequestSchema = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
});
export type VendorLoginRequest = z.infer<typeof VendorLoginRequestSchema>;

/** `mfa`: enter a code next. `enroll`: set up the authenticator app first (first sign-in). */
export const VendorLoginResponseSchema = z.object({ stage: z.enum(['mfa', 'enroll']) });
export type VendorLoginResponse = z.infer<typeof VendorLoginResponseSchema>;

export const VendorUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(VENDOR_ROLES),
  locale: z.enum(['en', 'bn']),
  mfaEnabled: z.boolean(),
  mustChangePassword: z.boolean(),
});
export type VendorUser = z.infer<typeof VendorUserSchema>;

/** `enroll` sessions may only set up MFA (or sign out); everything else answers MFA_REQUIRED. */
export const VendorMeResponseSchema = z.object({
  user: VendorUserSchema,
  stage: z.enum(['full', 'enroll']),
  permissions: z.array(z.string()),
});
export type VendorMeResponse = z.infer<typeof VendorMeResponseSchema>;

export const VendorSignedInResponseSchema = z.object({ user: VendorUserSchema });
export type VendorSignedInResponse = z.infer<typeof VendorSignedInResponseSchema>;

/** Enabling MFA completes the first sign-in: the recovery codes (shown once) and the user. */
export const VendorMfaEnableResponseSchema = RecoveryCodesResponseSchema.extend({
  user: VendorUserSchema,
});
export type VendorMfaEnableResponse = z.infer<typeof VendorMfaEnableResponseSchema>;

export {
  ChangePasswordRequestSchema,
  MfaEnableRequestSchema,
  MfaSetupResponseSchema,
  MfaVerifyRequestSchema,
  RecoveryCodesResponseSchema,
  RegenerateRecoveryCodesRequestSchema,
};
