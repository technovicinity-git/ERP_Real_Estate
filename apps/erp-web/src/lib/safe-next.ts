// Where to go after signing in: only a path inside this app, never another site
// ("//evil.test", "https://…", "/\evil") and never back to the auth pages.
const AUTH_PATHS = [
  '/login',
  '/login/mfa',
  '/forgot-password',
  '/change-password',
  '/portal/invite',
];

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL_CHARS = /[\u0000-\u001f]/;

export function safeNext(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return fallback;
  }
  if (CONTROL_CHARS.test(raw)) return fallback;
  const path = raw.split(/[?#]/)[0] ?? '';
  if (AUTH_PATHS.includes(path)) return fallback;
  return raw;
}

/** `/login?next=…` (and `expired=1` when the session ended rather than never existed). */
export function loginUrl(next: string, expired = false): string {
  const params = new URLSearchParams();
  if (expired) params.set('expired', '1');
  const target = safeNext(next, '');
  if (target && target !== '/') params.set('next', target);
  const query = params.toString();
  return query ? `/login?${query}` : '/login';
}
