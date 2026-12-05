// Where to go after signing in: only a path inside this app, never another site and never back
// to the sign-in pages.
const AUTH_PATHS = ['/login', '/login/mfa', '/enroll', '/change-password'];

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL_CHARS = /[\u0000-\u001f]/;

export function safeNext(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\'))
    return fallback;
  if (CONTROL_CHARS.test(raw)) return fallback;
  const path = raw.split(/[?#]/)[0] ?? '';
  if (AUTH_PATHS.includes(path) || path.startsWith('/cp/')) return fallback;
  return raw;
}

/** `/login?next=…` (and `expired=1` when the session ended). */
export function loginUrl(next: string, expired = false): string {
  const params = new URLSearchParams();
  if (expired) params.set('expired', '1');
  const target = safeNext(next, '');
  if (target && target !== '/') params.set('next', target);
  const query = params.toString();
  return query ? `/login?${query}` : '/login';
}
