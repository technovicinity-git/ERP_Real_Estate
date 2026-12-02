// Auth API shapes (docs/07 §4.1), shared by erp-api and the web client.
import { z } from 'zod';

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
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const LoginResponseSchema = z.object({
  user: AuthUserSchema,
  mustChangePassword: z.boolean(),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const MeCompanySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  /** null = all branches of the company. */
  branchIds: z.array(z.uuid()).nullable(),
});
export type MeCompany = z.infer<typeof MeCompanySchema>;

export const MeResponseSchema = z.object({
  user: AuthUserSchema,
  isSuperAdmin: z.boolean(),
  roles: z.array(z.object({ key: z.string(), name: I18nTextSchema })),
  companies: z.array(MeCompanySchema),
  defaultCompanyId: z.uuid().nullable(),
  /** Effective permission keys (RBAC, P1-04). Super admins have every permission. */
  permissions: z.array(z.string()),
  session: z.object({
    expiresAt: z.iso.datetime({ offset: true }),
    idleTimeoutMinutes: z.number().int(),
  }),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(1).max(1024),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const SwitchCompanyRequestSchema = z.object({ companyId: z.uuid() });
export type SwitchCompanyRequest = z.infer<typeof SwitchCompanyRequestSchema>;
