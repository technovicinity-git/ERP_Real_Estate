// Session gate (Next 16 `proxy`): console pages need the vendor session cookie, else →
// /login?next=…. Only presence is checked here; control-api validates every call.
import { CP_SESSION_COOKIE } from '@nexus/control-contracts';
import { type NextRequest, NextResponse } from 'next/server';

import { loginUrl } from './lib/safe-next';

const PUBLIC_PATHS = new Set(['/login']);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();
  if (request.cookies.has(CP_SESSION_COOKIE)) return NextResponse.next();
  return NextResponse.redirect(new URL(loginUrl(`${pathname}${search}`), request.url));
}

export const config = {
  matcher: [
    '/((?!cp/|_next/|favicon[.]ico|robots[.]txt|.*[.](?:svg|png|jpg|jpeg|webp|ico|txt|woff2?)$).*)',
  ],
};
