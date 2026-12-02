// Session and CSRF cookies (07 §1, 09 §1).
import { CSRF_COOKIE, SESSION_COOKIE } from '@nexus/contracts';
import type { CookieOptions, Request, Response } from 'express';

/** Reads one cookie from the request header (no cookie-parser dependency needed). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const raw = part.slice(index + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return undefined;
}

const base = (secure: boolean): CookieOptions => ({ path: '/', sameSite: 'lax', secure });

/**
 * Session cookie: HttpOnly (scripts can't read it), SameSite=Lax, Secure in production.
 * It lives as long as the session's absolute lifetime; the idle timeout is enforced server-side.
 */
export function setSessionCookies(
  res: Response,
  tokens: { session: string; csrf: string },
  expiresAt: Date,
  secure: boolean,
): void {
  res.cookie(SESSION_COOKIE, tokens.session, {
    ...base(secure),
    httpOnly: true,
    expires: expiresAt,
  });
  // Readable by the page so it can echo it in X-CSRF-Token (double-submit + synchronizer).
  res.cookie(CSRF_COOKIE, tokens.csrf, { ...base(secure), httpOnly: false, expires: expiresAt });
}

/** Pre-login CSRF cookie (session cookie, no expiry) used only for the login request. */
export function setPreSessionCsrfCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(CSRF_COOKIE, token, { ...base(secure), httpOnly: false });
}

export function clearAuthCookies(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, { ...base(secure), httpOnly: true });
  res.clearCookie(CSRF_COOKIE, { ...base(secure), httpOnly: false });
}
