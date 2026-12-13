// Client-side errors (docs/07 §2, docs/14 §6).
//   ApiError     — the server answered with an error (or an unreadable/unexpected body).
//   NetworkError — no answer at all: offline, DNS, CORS, or timed out.
import { AppError, type AppErrorOptions, type ErrorCode } from '@nexus/contracts';

export class ApiError extends AppError {
  /** HTTP status (0 never happens: no-response cases are NetworkError). */
  readonly httpStatus: number;
  /** Server request id for support ("Error ref: req_…", 14 §6), when known. */
  readonly requestId: string | undefined;
  /** Seconds from `Retry-After` (ACCOUNT_LOCKED, RATE_LIMITED), when the server sent it. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    options: AppErrorOptions & {
      httpStatus: number;
      requestId?: string | undefined;
      retryAfterSeconds?: number | undefined;
    },
  ) {
    super(code, message, options);
    this.name = 'ApiError';
    this.httpStatus = options.httpStatus;
    this.requestId = options.requestId;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export class NetworkError extends Error {
  constructor(
    readonly kind: 'offline' | 'timeout',
    options?: { cause?: unknown },
  ) {
    super(
      kind === 'timeout' ? 'The request timed out' : 'The server could not be reached',
      options,
    );
    this.name = 'NetworkError';
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isNetworkError(error: unknown): error is NetworkError {
  return error instanceof NetworkError;
}

/** Statuses that mean "something went wrong on our side / in between" (not user input). */
const UNEXPECTED_CODES: ReadonlySet<ErrorCode> = new Set(['INTERNAL', 'RATE_LIMITED']);

/**
 * True for errors a screen cannot explain inline and that deserve a global toast:
 * network failures, 5xx/INTERNAL, rate limiting. False for validation, business-rule,
 * conflict, permission and auth errors — the screen (or auth flow) handles those.
 */
export function isUnexpectedError(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  if (isApiError(error)) return error.httpStatus >= 500 || UNEXPECTED_CODES.has(error.code);
  return true; // a bug (TypeError etc.) is unexpected too
}

/** No usable session: never had one, it ended, or the MFA step is still due (P1-03). */
export function isSessionError(error: unknown): boolean {
  return (
    isApiError(error) &&
    (error.code === 'SESSION_EXPIRED' ||
      error.code === 'UNAUTHENTICATED' ||
      error.code === 'MFA_REQUIRED' ||
      error.code === 'MFA_SETUP_REQUIRED')
  );
}
