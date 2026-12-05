// API error → message for the sign-in screens (14 §6: plain words, no codes as main text).
import { isApiError, isNetworkError } from '@nexus/api-client';
import type { Translate } from '@nexus/i18n';

export function authErrorMessage(error: unknown, t: Translate): string {
  if (isNetworkError(error)) return t('errors.network');
  if (!isApiError(error)) return t('errors.unexpectedNoRef');
  switch (error.code) {
    case 'UNAUTHENTICATED':
      return t('cp.login.invalid');
    case 'ACCOUNT_LOCKED':
      return error.retryAfterSeconds
        ? t('auth.login.locked', { minutes: Math.max(1, Math.ceil(error.retryAfterSeconds / 60)) })
        : t('auth.login.lockedSoon');
    case 'RATE_LIMITED':
      return t('auth.login.rateLimited');
    case 'FORBIDDEN':
      return t('cp.login.forbidden');
    case 'VALIDATION_FAILED':
      return t('cp.login.required');
    default:
      return error.requestId
        ? t('errors.unexpected', { ref: error.requestId })
        : t('errors.unexpectedNoRef');
  }
}

/** A pending step ended (locked, timed out, signed out elsewhere): start again at sign-in. */
export function restartSignIn(error: unknown, next: string): boolean {
  if (
    !isApiError(error) ||
    !['ACCOUNT_LOCKED', 'SESSION_EXPIRED', 'UNAUTHENTICATED'].includes(error.code)
  )
    return false;
  const back = encodeURIComponent(next);
  window.location.assign(
    error.code === 'SESSION_EXPIRED' ? `/login?expired=1&next=${back}` : `/login?next=${back}`,
  );
  return true;
}
