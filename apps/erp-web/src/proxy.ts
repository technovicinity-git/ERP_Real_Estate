// Session gate (Next 16 `proxy`, formerly middleware): app pages need a session cookie,
// else → /login?next=…. Only the cookie's presence is checked here; the API validates the
// session on every call and a stale cookie ends in the same redirect (SESSION_EXPIRED).
import { SESSION_COOKIE } from '@nexus/contracts';
import { type NextRequest, NextResponse } from 'next/server';

import { loginUrl } from './lib/safe-next';

const PUBLIC_PATHS = new Set(['/login', '/forgot-password']);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();
  if (request.cookies.has(SESSION_COOKIE)) return NextResponse.next();
  return NextResponse.redirect(new URL(loginUrl(`${pathname}${search}`), request.url));
}

export const config = {
  // Everything except the API proxy, Next internals and static files.
  matcher: [
    '/((?!api/|_next/|brand/|favicon[.]ico|robots[.]txt|.*[.](?:svg|png|jpg|jpeg|webp|ico|txt|woff2?)$).*)',
  ],
};
