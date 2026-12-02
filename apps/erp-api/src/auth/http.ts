// Auth HTTP layer (07 §1, §4.1; 09 §1): authentication, CSRF and login rate-limit
// middleware, and the /auth routes. Order inside /api/v1:
//   authenticate → login rate limit → CSRF → routes
import {
  AppError,
  ChangePasswordRequestSchema,
  CSRF_COOKIE,
  CSRF_HEADER,
  LoginRequestSchema,
  type LoginResponse,
  LoginResponseSchema,
  MeResponseSchema,
  SESSION_COOKIE,
  SwitchCompanyRequestSchema,
} from '@nexus/contracts';
import { hashToken, newToken, safeEqual } from '@nexus/core-auth';
import { type Request, type RequestHandler, Router } from 'express';

import { validated } from '../middleware/validate.js';
import {
  clearAuthCookies,
  readCookie,
  setPreSessionCsrfCookie,
  setSessionCookies,
} from './cookies.js';
import type { CounterStore } from './counters.js';
import { type AuthService, type AuthSession, HttpAppError, type RequestMeta } from './service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The authenticated session (absent on public routes). */
      auth?: AuthSession;
    }
  }
}

/** Routes reachable without a session (paths relative to /api/v1). */
const PUBLIC_ROUTES = new Set(['GET /auth/csrf', 'POST /auth/login']);
/** What a user with a temporary password may still do. */
const PASSWORD_CHANGE_ALLOWED = new Set([
  'GET /auth/me',
  'POST /auth/logout',
  'POST /auth/password/change',
]);
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const routeKey = (req: Request) => `${req.method} ${req.path}`;

export function requestMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
    requestId: req.requestId,
  };
}

/** Resolves the session cookie into `req.auth` and fills ctx (tenant, user, company). */
export function authenticate(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    if (PUBLIC_ROUTES.has(routeKey(req))) {
      next();
      return;
    }
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    let session: AuthSession;
    try {
      session = await auth.authenticate(token);
    } catch (error) {
      clearAuthCookies(res, auth.config.cookieSecure);
      throw error;
    }
    req.auth = session;

    const ctx = req.ctx;
    ctx.tenantId = session.tenantId;
    ctx.user = { id: session.userId, username: session.username };
    ctx.sessionId = session.sessionId;
    ctx.log = ctx.log.child({ tenantId: session.tenantId, userId: session.userId });
    // X-Company-Id is per request (07 §1) but must be one of the user's companies.
    const requested = ctx.companyId;
    const access = requested
      ? session.companies.find((c) => c.companyId === requested)
      : (session.companies.find((c) => c.isDefault) ?? session.companies[0]);
    if (requested && !access) {
      throw new AppError('FORBIDDEN', 'You do not have access to this company');
    }
    ctx.companyId = access?.companyId ?? null;
    ctx.branchIds = access?.branchIds ?? [];

    if (session.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(routeKey(req))) {
      throw new AppError('PASSWORD_CHANGE_REQUIRED', 'Change your password to continue');
    }
    next();
  };
}

/**
 * Login rate limit per client IP (07 §1: 10/min), counted in Valkey so it holds across
 * API replicas. Runs before the password is checked.
 */
export function loginRateLimit(counters: CounterStore, perMinute: number): RequestHandler {
  return async (req, res, next) => {
    const state = await counters.hit(`rl:login:${req.ip ?? 'unknown'}`, 60);
    if (state.count > perMinute) {
      res.set('Retry-After', String(state.ttlSeconds || 60));
      throw new AppError(
        'RATE_LIMITED',
        'Too many sign-in attempts from this network. Wait a minute.',
      );
    }
    next();
  };
}

/**
 * CSRF for cookie auth (07 §1). The header must equal the readable cookie (double-submit)
 * and, with a session, hash to the session's CSRF token (synchronizer) — so a cookie
 * planted by a sibling sub-domain is not enough. Safe methods are not checked.
 */
export function csrfProtection(): RequestHandler {
  return (req, _res, next) => {
    if (!UNSAFE.has(req.method)) {
      next();
      return;
    }
    const header = req.get(CSRF_HEADER) ?? '';
    const cookie = readCookie(req, CSRF_COOKIE) ?? '';
    const valid =
      header !== '' &&
      safeEqual(header, cookie) &&
      (!req.auth || safeEqual(hashToken(header), req.auth.csrfTokenHash));
    if (!valid)
      throw new AppError('FORBIDDEN', 'Invalid CSRF token. Reload the page and try again.');
    next();
  };
}

export function authRoutes(auth: AuthService): Router {
  const router = Router();
  const secure = () => auth.config.cookieSecure;

  // A CSRF token for the login form. A signed-in browser keeps its session-bound token.
  router.get('/auth/csrf', (req, res) => {
    if (!readCookie(req, SESSION_COOKIE) || !readCookie(req, CSRF_COOKIE)) {
      setPreSessionCsrfCookie(res, newToken(), secure());
    }
    res.status(204).end();
  });

  router.post(
    '/auth/login',
    validated({ body: LoginRequestSchema }, async ({ body }, _ctx, req, res) => {
      const { user, session } = await auth.login(body, requestMeta(req));
      setSessionCookies(
        res,
        { session: session.sessionToken, csrf: session.csrfToken },
        session.expiresAt,
        secure(),
      );
      const payload: LoginResponse = { user, mustChangePassword: user.mustChangePassword };
      // Output goes through its contract schema too (AGENTS §2): unknown keys are stripped,
      // so an internal field can never reach the client by accident.
      res.json(LoginResponseSchema.parse(payload));
    }),
  );

  router.post('/auth/logout', async (req, res) => {
    if (req.auth) await auth.logout(req.auth, requestMeta(req));
    clearAuthCookies(res, secure());
    res.status(204).end();
  });

  router.get('/auth/me', async (req, res) => {
    res.json(MeResponseSchema.parse(await auth.me(req.auth!)));
  });

  router.post(
    '/auth/password/change',
    validated({ body: ChangePasswordRequestSchema }, async ({ body }, _ctx, req, res) => {
      const issued = await auth.changePassword(req.auth!, body, requestMeta(req));
      setSessionCookies(
        res,
        { session: issued.sessionToken, csrf: issued.csrfToken },
        issued.expiresAt,
        secure(),
      );
      res.status(204).end();
    }),
  );

  router.post(
    '/auth/switch-company',
    validated({ body: SwitchCompanyRequestSchema }, async ({ body }, _ctx, req, res) => {
      await auth.switchDefaultCompany(req.auth!, body.companyId, requestMeta(req));
      res.status(204).end();
    }),
  );

  return router;
}

export { HttpAppError };
