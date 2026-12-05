// Vendor auth over HTTP (docs/04 §7, 07 §5, P3-01): cookies, CSRF, the session gate with its
// stages, the optional IP allowlist, sign-in rate limits, permission checks, the /auth routes.
import { BlockList, isIP } from 'node:net';

import { AppError } from '@nexus/contracts';
import {
  ChangePasswordRequestSchema,
  CP_CSRF_COOKIE,
  CP_SESSION_COOKIE,
  CSRF_HEADER,
  MfaEnableRequestSchema,
  MfaSetupResponseSchema,
  MfaVerifyRequestSchema,
  RecoveryCodesResponseSchema,
  RegenerateRecoveryCodesRequestSchema,
  VendorLoginRequestSchema,
  VendorLoginResponseSchema,
  VendorMeResponseSchema,
  VendorMfaEnableResponseSchema,
  VendorSignedInResponseSchema,
} from '@nexus/control-contracts';
import { hashToken, newToken, safeEqual } from '@nexus/core-auth';
import { type CounterStore, readCookie } from '@nexus/server-kit';
import {
  type CookieOptions,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from 'express';

import { validated } from '../middleware/validate.js';
import type { IssuedSession, RequestMeta, VendorAuthService, VendorSession } from './service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The vendor session (absent on public routes). */
      vendor?: VendorSession;
    }
  }
}

const PUBLIC_ROUTES = new Set(['GET /auth/csrf', 'POST /auth/login']);
/** A pending session (`mfa`): enter the code, or give up. */
const MFA_ALLOWED = new Set(['POST /auth/mfa/verify', 'POST /auth/logout']);
/** An `enroll` session: set up the authenticator app (mandatory), or give up. */
const ENROLL_ALLOWED = new Set([
  'GET /auth/me',
  'POST /auth/mfa/setup',
  'POST /auth/mfa/enable',
  'POST /auth/logout',
]);
/** With a temporary password (after MFA). */
const PASSWORD_CHANGE_ALLOWED = new Set([
  'GET /auth/me',
  'POST /auth/logout',
  'POST /auth/password/change',
]);
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const RATE_LIMITED_ROUTES = ['/auth/login', '/auth/mfa/verify', '/auth/mfa/enable'];

const routeKey = (req: Request) => `${req.method} ${req.path}`;

export function requestMeta(req: Request): RequestMeta {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null, requestId: req.requestId };
}

// ------------------------------------------------------------------ cookies

// Path `/` (control-web proxies /cp on the same origin); names differ from the runtime's.
const base = (secure: boolean): CookieOptions => ({ path: '/', sameSite: 'strict', secure });

function setSessionCookies(res: Response, issued: IssuedSession, secure: boolean) {
  res.cookie(CP_SESSION_COOKIE, issued.sessionToken, {
    ...base(secure),
    httpOnly: true,
    expires: issued.expiresAt,
  });
  res.cookie(CP_CSRF_COOKIE, issued.csrfToken, {
    ...base(secure),
    httpOnly: false,
    expires: issued.expiresAt,
  });
}

function clearAuthCookies(res: Response, secure: boolean) {
  res.clearCookie(CP_SESSION_COOKIE, { ...base(secure), httpOnly: true });
  res.clearCookie(CP_CSRF_COOKIE, { ...base(secure), httpOnly: false });
}

// --------------------------------------------------------------- middleware

/** Optional allowlist (04 §7): other client IPs get 403 before anything else runs. */
export function ipAllowlist(entries: readonly string[]): RequestHandler {
  if (!entries.length) return (_req, _res, next) => next();
  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', prefix] = entry.split('/');
    const type = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return (req, _res, next) => {
    const raw = (req.ip ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
    const family = isIP(raw);
    if (!family || !list.check(raw, family === 6 ? 'ipv6' : 'ipv4')) {
      throw new AppError('FORBIDDEN', 'This network is not allowed to use the vendor console');
    }
    next();
  };
}

/** Resolves the session cookie into `req.vendor` and enforces the stage gates. */
export function authenticate(auth: VendorAuthService): RequestHandler {
  return async (req, res, next) => {
    if (PUBLIC_ROUTES.has(routeKey(req))) {
      next();
      return;
    }
    const token = readCookie(req, CP_SESSION_COOKIE);
    if (!token) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    let session: VendorSession;
    try {
      session = await auth.authenticate(token);
    } catch (error) {
      clearAuthCookies(res, auth.config.cookieSecure);
      throw error;
    }
    req.vendor = session;
    req.log = req.log.child({ vendorUserId: session.userId });
    const key = routeKey(req);
    if (session.stage === 'mfa' && !MFA_ALLOWED.has(key)) {
      throw new AppError('MFA_REQUIRED', 'Enter the code from your authenticator app');
    }
    if (session.stage === 'enroll' && !ENROLL_ALLOWED.has(key)) {
      throw new AppError('MFA_SETUP_REQUIRED', 'Set up two-step verification to continue');
    }
    if (
      session.stage === 'full' &&
      session.mustChangePassword &&
      !PASSWORD_CHANGE_ALLOWED.has(key)
    ) {
      throw new AppError('PASSWORD_CHANGE_REQUIRED', 'Change your password to continue');
    }
    next();
  };
}

/**
 * CSRF (07 §1): the header equals the readable cookie and, with a session, hashes to the
 * session's token. Safe methods are not checked.
 */
export function csrfProtection(): RequestHandler {
  return (req, _res, next) => {
    if (!UNSAFE.has(req.method)) {
      next();
      return;
    }
    const header = req.get(CSRF_HEADER) ?? '';
    const cookie = readCookie(req, CP_CSRF_COOKIE) ?? '';
    const valid =
      header !== '' &&
      safeEqual(header, cookie) &&
      (!req.vendor || safeEqual(hashToken(header), req.vendor.csrfTokenHash));
    if (!valid)
      throw new AppError('FORBIDDEN', 'Invalid CSRF token. Reload the page and try again.');
    next();
  };
}

/** Per-IP limit on routes that check a secret (counted in Valkey across replicas). */
export function signInRateLimit(counters: CounterStore, perMinute: number): RequestHandler {
  return async (req, res, next) => {
    const state = await counters.hit(`cp:rl:${req.ip ?? 'unknown'}`, 60);
    if (state.count > perMinute) {
      res.set('Retry-After', String(state.ttlSeconds || 60));
      throw new AppError('RATE_LIMITED', 'Too many attempts from this network. Wait a minute.');
    }
    next();
  };
}

/** Route guard by permission key — never by role (AGENTS rule 12). */
export function requirePermission(key: string): RequestHandler {
  return (req, _res, next) => {
    if (!req.vendor?.permissions.has(key))
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    next();
  };
}

/** Any one of the keys (e.g. saving the Studio draft with any studio edit key). */
export function requireAnyPermission(keys: readonly string[]): RequestHandler {
  return (req, _res, next) => {
    if (!keys.some((k) => req.vendor?.permissions.has(k)))
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    next();
  };
}

// ------------------------------------------------------------------ routes

export function authRoutes(auth: VendorAuthService): Router {
  const r = Router();
  const secure = () => auth.config.cookieSecure;

  r.get('/auth/csrf', (req, res) => {
    if (!readCookie(req, CP_SESSION_COOKIE) || !readCookie(req, CP_CSRF_COOKIE)) {
      res.cookie(CP_CSRF_COOKIE, newToken(), { ...base(secure()), httpOnly: false });
    }
    res.status(204).end();
  });

  r.post(
    '/auth/login',
    validated({ body: VendorLoginRequestSchema }, async ({ body }, req, res) => {
      const result = await auth.login(body, requestMeta(req));
      setSessionCookies(res, result.session, secure());
      res.json(VendorLoginResponseSchema.parse({ stage: result.stage }));
    }),
  );

  r.post('/auth/logout', async (req, res) => {
    if (req.vendor) await auth.logout(req.vendor, requestMeta(req));
    clearAuthCookies(res, secure());
    res.status(204).end();
  });

  r.get('/auth/me', async (req, res) => {
    const session = req.vendor!;
    const user = await auth.me(session);
    res.json(
      VendorMeResponseSchema.parse({
        user,
        stage: session.stage,
        permissions: [...session.permissions].sort(),
      }),
    );
  });

  const endOnLock = async (res: Response, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      // Locked: the pending session has ended — so do the cookies.
      if (error instanceof AppError && error.code === 'ACCOUNT_LOCKED')
        clearAuthCookies(res, secure());
      throw error;
    }
  };

  r.post(
    '/auth/mfa/verify',
    validated({ body: MfaVerifyRequestSchema }, async ({ body }, req, res) => {
      if (req.vendor!.stage !== 'mfa')
        throw new AppError('INVALID_STATE', 'You are already signed in');
      await endOnLock(res, async () => {
        const { user, session } = await auth.verifyMfa(req.vendor!, body, requestMeta(req));
        setSessionCookies(res, session, secure());
        res.json(VendorSignedInResponseSchema.parse({ user }));
      });
    }),
  );

  r.post('/auth/mfa/setup', async (req, res) => {
    res.json(MfaSetupResponseSchema.parse(await auth.setupMfa(req.vendor!)));
  });

  r.post(
    '/auth/mfa/enable',
    validated({ body: MfaEnableRequestSchema }, async ({ body }, req, res) => {
      await endOnLock(res, async () => {
        const result = await auth.enableMfa(req.vendor!, body.code, requestMeta(req));
        setSessionCookies(res, result.session, secure());
        res.json(
          VendorMfaEnableResponseSchema.parse({
            user: result.user,
            recoveryCodes: result.recoveryCodes,
          }),
        );
      });
    }),
  );

  r.post(
    '/auth/mfa/recovery-codes',
    validated({ body: RegenerateRecoveryCodesRequestSchema }, async ({ body }, req, res) => {
      const recoveryCodes = await auth.regenerateRecoveryCodes(
        req.vendor!,
        body.code,
        requestMeta(req),
      );
      res.json(RecoveryCodesResponseSchema.parse({ recoveryCodes }));
    }),
  );

  r.post(
    '/auth/password/change',
    validated({ body: ChangePasswordRequestSchema }, async ({ body }, req, res) => {
      const issued = await auth.changePassword(req.vendor!, body, requestMeta(req));
      setSessionCookies(res, issued, secure());
      res.status(204).end();
    }),
  );

  return r;
}
