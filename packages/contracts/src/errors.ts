// Typed application errors and the API error body (docs/07-API-SPEC.md §2,
// docs/11-CODING-STANDARDS.md §1: "throw typed AppError(code, message, details)").
import { z } from 'zod';

/** Every API error code and its HTTP status (07 §2). */
export const ERROR_HTTP_STATUS = {
  VALIDATION_FAILED: 400,
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  SESSION_EXPIRED: 401,
  /** The password was right; the second factor (TOTP or recovery code) is still due (P1-03). */
  MFA_REQUIRED: 401,
  LICENSE_READONLY: 402,
  MODULE_NOT_LICENSED: 402,
  LIMIT_REACHED: 402,
  FORBIDDEN: 403,
  FIELD_FORBIDDEN: 403,
  /** Too many failed logins; `Retry-After` says when to try again (09 §1). */
  ACCOUNT_LOCKED: 403,
  /** Vendor console (04 §7): MFA is mandatory and not set up yet — only enrolment is allowed. */
  MFA_SETUP_REQUIRED: 403,
  /** Signed in with a temporary password: only me/logout/password change are allowed. */
  PASSWORD_CHANGE_REQUIRED: 403,
  /** "View as user" is a read-only simulation: writes, exports and prints are refused (09 §2.6). */
  VIEW_AS_READ_ONLY: 403,
  /** View-as ended (expired, or the administrator no longer covers the user's access). */
  VIEW_AS_ENDED: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  DUPLICATE: 409,
  INVALID_STATE: 409,
  UNIT_NOT_AVAILABLE: 409,
  BUSINESS_RULE: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  /** The install is being updated (the proxy answers while the app is stopped, 10 §5, P9-06). */
  MAINTENANCE: 503,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;

export const ERROR_CODES = Object.keys(ERROR_HTTP_STATUS) as [ErrorCode, ...ErrorCode[]];

export const ErrorCodeSchema = z.enum(ERROR_CODES);

/** One field-level problem, e.g. `{ path: 'schedule[2].amount', code: 'too_small', ... }`. */
export const ErrorDetailSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

/** The JSON body of every error response (07 §2). */
export const ErrorResponseSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.array(ErrorDetailSchema).optional(),
    /** Only for `BUSINESS_RULE`: which rule failed, e.g. `period_locked`. */
    rule: z.string().optional(),
    requestId: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export interface AppErrorOptions {
  details?: ErrorDetail[];
  rule?: string;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: ErrorDetail[] | undefined;
  readonly rule: string | undefined;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_HTTP_STATUS[code];
    this.details = options.details;
    this.rule = options.rule;
  }

  /** Converts a Zod error into `VALIDATION_FAILED` with 07-style paths (`lines[2].amount`). */
  static fromZod(error: z.ZodError, message = 'Some fields are invalid'): AppError {
    const details = error.issues.map((issue) => ({
      path: formatPath(issue.path),
      code: issue.code,
      message: issue.message,
    }));
    return new AppError('VALIDATION_FAILED', message, { details });
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/** `['schedule', 2, 'amount']` → `'schedule[2].amount'`. */
export function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((out, key) => {
    if (typeof key === 'number') return `${out}[${key}]`;
    const name = String(key);
    return out === '' ? name : `${out}.${name}`;
  }, '');
}

/**
 * Builds the error body for any thrown value. Unknown errors become `INTERNAL` with a
 * generic message so internals (stack traces, SQL) never reach the client.
 */
export function toErrorResponse(error: unknown, requestId: string): ErrorResponse {
  if (!isAppError(error)) {
    return { error: { code: 'INTERNAL', message: 'Internal server error', requestId } };
  }
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      ...(error.rule ? { rule: error.rule } : {}),
      requestId,
    },
  };
}
