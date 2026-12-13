// API error → message for the auth forms (14 §6: plain words, no codes as main text).
import { isApiError, isNetworkError } from '@nexus/api-client';
import type { Translate } from '@nexus/i18n';

export function loginErrorMessage(error: unknown, t: Translate): string {
  if (isNetworkError(error)) return t('errors.network');
  if (!isApiError(error)) return t('errors.unexpectedNoRef');
  switch (error.code) {
    case 'UNAUTHENTICATED':
      return t('auth.login.invalid');
    case 'ACCOUNT_LOCKED':
      return error.retryAfterSeconds
        ? t('auth.login.locked', { minutes: Math.max(1, Math.ceil(error.retryAfterSeconds / 60)) })
        : t('auth.login.lockedSoon');
    case 'RATE_LIMITED':
      return t('auth.login.rateLimited');
    case 'FORBIDDEN':
      return t('auth.login.disabled');
    case 'VALIDATION_FAILED':
      return t('auth.login.required');
    default:
      return error.requestId
        ? t('errors.unexpected', { ref: error.requestId })
        : t('errors.unexpectedNoRef');
  }
}
