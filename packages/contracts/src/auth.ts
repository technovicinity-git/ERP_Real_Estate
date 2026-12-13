// Auth API shapes (docs/07 §4.1), shared by erp-api and the web client.
import { z } from 'zod';

import { ViewAsStateSchema } from './admin.js';

/** Session cookie (HttpOnly, opaque token) and the readable CSRF cookie (07 §1). */
export const SESSION_COOKIE = 'nexus_session';
export const CSRF_COOKIE = 'nexus_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

const I18nTextSchema = z.object({ en: z.string(), bn: z.string().optional() });

export const LoginRequestSchema = z.object({
  /** Username or e-mail address. */
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(1024),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  locale: z.enum(['en', 'bn']),
  tz: z.string(),
  mustChangePassword: z.boolean(),
  mfaEnabled: z.boolean(),
  /** `member`: a group-housing member in the portal (P5b-12) — only /portal and /auth routes. */
  kind: z.enum(['staff', 'member']).default('staff'),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

/**
 * Signed in, or — for a user with MFA — the password was right and the second factor is due:
 * the browser holds a pending session that only `POST /auth/mfa/verify` accepts (P1-03).
 */
export const SignedInResponseSchema = z.object({
  mfaRequired: z.literal(false),
  user: AuthUserSchema,
  mustChangePassword: z.boolean(),
});
export type SignedInResponse = z.infer<typeof SignedInResponseSchema>;

export const LoginResponseSchema = z.discriminatedUnion('mfaRequired', [
  SignedInResponseSchema,
  z.object({ mfaRequired: z.literal(true) }),
]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const MeCompanySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  /** `fund` = a fund book (a project's joint account, accounting.md §1.1); absent = company. */
  kind: z.enum(['company', 'fund']).optional(),
  /** null = all branches of the company. */
  branchIds: z.array(z.uuid()).nullable(),
});
export type MeCompany = z.infer<typeof MeCompanySchema>;

/** License state of the installation (05 §3.3), shown as a banner when not active. */
export const LicenseStatusSchema = z.object({
  mode: z.enum(['dev', 'licensed']),
  state: z.enum(['active', 'grace', 'readonly', 'invalid']),
  reasons: z.array(z.string()),
  expiresAt: z.string().nullable(),
  graceUntil: z.string().nullable(),
});
export type LicenseStatusView = z.infer<typeof LicenseStatusSchema>;

export const MeResponseSchema = z.object({
  user: AuthUserSchema,
  isSuperAdmin: z.boolean(),
  roles: z.array(z.object({ key: z.string(), name: I18nTextSchema })),
  companies: z.array(MeCompanySchema),
  defaultCompanyId: z.uuid().nullable(),
  /** Effective permission keys (RBAC, P1-04). Super admins have every permission. */
  permissions: z.array(z.string()),
  mfa: z.object({
    enabled: z.boolean(),
    /** Unused recovery codes left (0 when MFA is off). */
    recoveryCodesRemaining: z.number().int().min(0),
  }),
  session: z.object({
    expiresAt: z.iso.datetime({ offset: true }),
    idleTimeoutMinutes: z.number().int(),
  }),
  /** Set while an administrator views as this user (read-only, 09 §2.6 #8). */
  viewAs: ViewAsStateSchema.nullable().optional(),
  /** The installation's license state (P3-05); absent where no license service runs (tests). */
  license: LicenseStatusSchema.optional(),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(1).max(1024),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const SwitchCompanyRequestSchema = z.object({ companyId: z.uuid() });
export type SwitchCompanyRequest = z.infer<typeof SwitchCompanyRequestSchema>;

// ------------------------------------------------------------------ MFA (P1-03, 09 §1)

/** A 6-digit TOTP code (spaces typed by the user are removed). */
export const TotpCodeSchema = z
  .string()
  .transform((v) => v.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'));

/** A recovery code as typed: `xxxxx-xxxxx`, any case, dash and spaces optional. */
export const RecoveryCodeInputSchema = z.string().trim().min(10).max(20);

/** Second step of sign-in: a code from the authenticator app, or a recovery code. */
export const MfaVerifyRequestSchema = z.union([
  z.object({ code: TotpCodeSchema }).strict(),
  z.object({ recoveryCode: RecoveryCodeInputSchema }).strict(),
]);
export type MfaVerifyRequest = z.infer<typeof MfaVerifyRequestSchema>;

/** Start of MFA setup: the secret for manual entry and the URI shown as a QR code. */
export const MfaSetupResponseSchema = z.object({
  secret: z.string(),
  otpauthUri: z.string(),
});
export type MfaSetupResponse = z.infer<typeof MfaSetupResponseSchema>;

export const MfaEnableRequestSchema = z.object({ code: TotpCodeSchema });
export type MfaEnableRequest = z.infer<typeof MfaEnableRequestSchema>;

/** Recovery codes — returned once (on enabling MFA or regenerating), never again. */
export const RecoveryCodesResponseSchema = z.object({ recoveryCodes: z.array(z.string()) });
export type RecoveryCodesResponse = z.infer<typeof RecoveryCodesResponseSchema>;

export const RegenerateRecoveryCodesRequestSchema = z.object({ code: TotpCodeSchema });
export type RegenerateRecoveryCodesRequest = z.infer<typeof RegenerateRecoveryCodesRequestSchema>;

/** Turning MFA off needs the password and a current code (TOTP or recovery code). */
export const MfaDisableRequestSchema = z.object({
  password: z.string().min(1).max(1024),
  code: z.string().trim().min(6).max(20),
});
export type MfaDisableRequest = z.infer<typeof MfaDisableRequestSchema>;

// ------------------------------------------------------- password reset (P1-03, 09 §1)

export const ForgotPasswordRequestSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
});
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequestSchema>;

export const ResetPasswordRequestSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  code: TotpCodeSchema,
  newPassword: z.string().min(1).max(1024),
});
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;

// ------------------------------------------------------------------ portal invitations (P5b-12)

/** Sets the first password of an invited member (the link's token is the credential). */
export const AcceptInvitationRequestSchema = z.object({
  token: z.string().trim().min(20).max(200),
  password: z.string().min(1).max(1024),
});
export type AcceptInvitationRequest = z.infer<typeof AcceptInvitationRequestSchema>;
export const AcceptInvitationResponseSchema = z.object({ username: z.string() });
