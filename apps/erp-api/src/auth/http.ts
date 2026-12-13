// Auth HTTP layer (07 §1, §4.1; 09 §1): authentication, CSRF and login rate-limit
// middleware, and the /auth routes. Order inside /api/v1:
//   authenticate → login rate limit → CSRF → routes
import {
  AcceptInvitationRequestSchema,
  AcceptInvitationResponseSchema,
  AppError,
  ChangePasswordRequestSchema,
  CSRF_COOKIE,
  CSRF_HEADER,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  type LoginResponse,
  LoginResponseSchema,
  MeResponseSchema,
  MfaDisableRequestSchema,
  MfaEnableRequestSchema,
  MfaSetupResponseSchema,
  MfaVerifyRequestSchema,
  RecoveryCodesResponseSchema,
  RegenerateRecoveryCodesRequestSchema,
  ResetPasswordRequestSchema,
  SESSION_COOKIE,
  StartViewAsRequestSchema,
  SwitchCompanyRequestSchema,
} from '@nexus/contracts';
import { hashToken, newToken, permissionKeys, safeEqual } from '@nexus/core-auth';
import { type Request, type RequestHandler, type Response, Router } from 'express';

import { validated } from '../middleware/validate.js';
import { requirePermission } from '../rbac/http.js';
import {
  clearAuthCookies,
  readCookie,
  setPreSessionCsrfCookie,
  setSessionCookies,
} from './cookies.js';
import type { CounterStore } from './counters.js';
import type { InvitationService } from './invitations.js';
import type { MfaService } from './mfa.js';
import type { PasswordResetService, ResetMail } from './password-reset.js';
import {
  type AuthService,
  type AuthSession,
  HttpAppError,
  type IssuedSession,
  type RequestMeta,
} from './service.js';
import type { ViewAsService } from './view-as.js';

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
const PUBLIC_ROUTES = new Set([
  'GET /auth/csrf',
  'POST /auth/login',
  'POST /auth/password/forgot',
  'POST /auth/password/reset',
  'POST /auth/invitation/accept',
]);
/** Signed file downloads (P1-08): the link's signature is the credential, not a session. */
const PUBLIC_PATTERNS = [/^GET \/files\/[0-9a-f-]{36}\/content$/i];
/** What a pending (`mfa` stage) session may do: enter the code, or give up. */
const MFA_PENDING_ALLOWED = new Set(['POST /auth/mfa/verify', 'POST /auth/logout']);
/** Public routes that check a secret (password or code): per-IP rate limit (07 §1). */
export const RATE_LIMITED_ROUTES = [
  '/auth/login',
  '/auth/mfa/verify',
  '/auth/password/reset',
  '/auth/invitation/accept',
];
/** Members (users of kind `member`, P5b-12) reach only their own portal and their session. */
const MEMBER_ALLOWED = [/^\/auth\//, /^\/group-housing\/portal(\/|$)/];
/** What a user with a temporary password may still do. */
const PASSWORD_CHANGE_ALLOWED = new Set([
  'GET /auth/me',
  'POST /auth/logout',
  'POST /auth/password/change',
]);
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** The only writes allowed while viewing as another user (read-only, P1-04c). */
const VIEW_AS_ALLOWED = new Set(['POST /auth/view-as/stop', 'POST /auth/logout']);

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
    if (PUBLIC_ROUTES.has(routeKey(req)) || PUBLIC_PATTERNS.some((p) => p.test(routeKey(req)))) {
      next();
      return;
    }
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    let session: AuthSession;
    try {
      session = await auth.authenticate(token, requestMeta(req));
    } catch (error) {
      clearAuthCookies(res, auth.config.cookieSecure);
      throw error;
    }
    req.auth = session;
    if (session.stage === 'mfa' && !MFA_PENDING_ALLOWED.has(routeKey(req))) {
      throw new AppError('MFA_REQUIRED', 'Enter the code from your authenticator app');
    }

    const ctx = req.ctx;
    ctx.tenantId = session.tenantId;
    ctx.sessionId = session.sessionId;
    if (session.viewAs) {
      // Reads as the viewed user; the administrator stays on record (logs, the audit of
      // start/stop). Nothing else may be written.
      ctx.user = { id: session.viewAs.userId, username: session.viewAs.username };
      ctx.viewAs = { byUserId: session.userId, byUsername: session.username };
      ctx.log = ctx.log.child({
        tenantId: session.tenantId,
        userId: session.viewAs.userId,
        viewAsBy: session.userId,
      });
      if (UNSAFE.has(req.method) && !VIEW_AS_ALLOWED.has(routeKey(req))) {
        throw new AppError(
          'VIEW_AS_READ_ONLY',
          'You are viewing as another user: nothing can be changed. Stop viewing to continue.',
        );
      }
    } else {
      ctx.user = { id: session.userId, username: session.username };
      ctx.log = ctx.log.child({ tenantId: session.tenantId, userId: session.userId });
    }
    // X-Company-Id is per request (07 §1) but must be one of the user's companies.
    const requested = ctx.companyId;
    const access = requested
      ? session.companies.find((c) => c.companyId === requested)
      : (session.companies.find((c) => c.isDefault) ?? session.companies[0]);
    if (requested && !access) {
      throw new AppError('FORBIDDEN', 'You do not have access to this company');
    }
    ctx.companyId = access?.companyId ?? null;
    ctx.companyIds = session.companies.map((c) => c.companyId);
    ctx.branchIds = access?.branchIds ?? [];

    if (session.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(routeKey(req))) {
      throw new AppError('PASSWORD_CHANGE_REQUIRED', 'Change your password to continue');
    }
    // Office routes are not for members, whatever permission a misconfigured role gives them.
    if (session.kind === 'member' && !MEMBER_ALLOWED.some((p) => p.test(req.path))) {
      throw new AppError(
        'FORBIDDEN',
        'This is the office part of the system: use the member portal',
        {
          rule: 'portal_only',
        },
      );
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
 * Requests per minute per signed-in user (P9-08): a stolen session or a runaway script can't
 * flood the server. Per user, not per IP — a whole office often shares one address. Public
 * routes have their own limits.
 */
export function apiRateLimit(counters: CounterStore, perMinute: number): RequestHandler {
  return async (req, res, next) => {
    if (!req.auth) {
      next();
      return;
    }
    const state = await counters.hit(`rl:api:user:${req.auth.userId}`, 60);
    if (state.count > perMinute) {
      res.set('Retry-After', String(state.ttlSeconds || 60));
      throw new AppError('RATE_LIMITED', 'Too many requests. Wait a minute and try again.');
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

export interface AuthRouteDeps {
  auth: AuthService;
  viewAs: ViewAsService;
  mfa: MfaService;
  passwordReset: PasswordResetService;
  /** Portal invitations (P5b-12): the first password of an invited member. */
  invitations?: InvitationService;
  /** Sends the reset code (through the client's e-mail provider, P1-10); rejects on failure. */
  sendResetMail: (mail: ResetMail) => Promise<void>;
  /** The installation's license (P3-05): its state goes into /auth/me. */
  license?: {
    status(): {
      mode: 'dev' | 'licensed';
      state: 'active' | 'grace' | 'readonly' | 'invalid';
      reasons: string[];
      expiresAt: string | null;
      graceUntil: string | null;
    };
  };
}

export function authRoutes({
  auth,
  viewAs,
  mfa,
  passwordReset,
  sendResetMail,
  license,
  invitations,
}: AuthRouteDeps): Router {
  const router = Router();
  const secure = () => auth.config.cookieSecure;
  const giveCookies = (res: Response, issued: IssuedSession) =>
    setSessionCookies(
      res,
      { session: issued.sessionToken, csrf: issued.csrfToken },
      issued.expiresAt,
      secure(),
    );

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
      const result = await auth.login(body, requestMeta(req));
      giveCookies(res, result.session);
      const payload: LoginResponse = result.mfaRequired
        ? { mfaRequired: true }
        : {
            mfaRequired: false,
            user: result.user,
            mustChangePassword: result.user.mustChangePassword,
          };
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
    const [me, access] = await Promise.all([auth.me(req.auth!), req.ctx.access()]);
    // Effective permission keys in the request's company (X-Company-Id or default), P1-04.
    res.json(
      MeResponseSchema.parse({
        ...me,
        permissions: access ? permissionKeys(access) : [],
        ...(license ? { license: license.status() } : {}),
      }),
    );
  });

  // ------------------------------------------------------- view as (P1-04c)

  router.post(
    '/auth/view-as',
    requirePermission('core.rbac.view_as'),
    validated({ body: StartViewAsRequestSchema }, async ({ body }, _ctx, req, res) => {
      await viewAs.start(req.auth!, body.userId, requestMeta(req));
      res.status(204).end();
    }),
  );

  router.post('/auth/view-as/stop', async (req, res) => {
    await viewAs.stop(req.auth!, requestMeta(req));
    res.status(204).end();
  });

  router.post(
    '/auth/password/change',
    validated({ body: ChangePasswordRequestSchema }, async ({ body }, _ctx, req, res) => {
      const issued = await auth.changePassword(req.auth!, body, requestMeta(req));
      giveCookies(res, issued);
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

  // ------------------------------------------------------------------ MFA (P1-03)

  router.post(
    '/auth/mfa/verify',
    validated({ body: MfaVerifyRequestSchema }, async ({ body }, _ctx, req, res) => {
      if (req.auth!.stage !== 'mfa') {
        throw new AppError('INVALID_STATE', 'You are already signed in');
      }
      try {
        const { user, session } = await mfa.verify(req.auth!, body, requestMeta(req));
        giveCookies(res, session);
        const payload: LoginResponse = {
          mfaRequired: false,
          user,
          mustChangePassword: user.mustChangePassword,
        };
        res.json(LoginResponseSchema.parse(payload));
      } catch (error) {
        // Locked: the pending session has ended — so do the cookies.
        if (error instanceof AppError && error.code === 'ACCOUNT_LOCKED') {
          clearAuthCookies(res, secure());
        }
        throw error;
      }
    }),
  );

  router.post('/auth/mfa/setup', async (req, res) => {
    res.json(MfaSetupResponseSchema.parse(await mfa.setup(req.auth!)));
  });

  router.post(
    '/auth/mfa/enable',
    validated({ body: MfaEnableRequestSchema }, async ({ body }, _ctx, req, res) => {
      const recoveryCodes = await mfa.enable(req.auth!, body.code, requestMeta(req));
      res.json(RecoveryCodesResponseSchema.parse({ recoveryCodes }));
    }),
  );

  router.post(
    '/auth/mfa/recovery-codes',
    validated({ body: RegenerateRecoveryCodesRequestSchema }, async ({ body }, _ctx, req, res) => {
      const recoveryCodes = await mfa.regenerateRecoveryCodes(
        req.auth!,
        body.code,
        requestMeta(req),
      );
      res.json(RecoveryCodesResponseSchema.parse({ recoveryCodes }));
    }),
  );

  router.post(
    '/auth/mfa/disable',
    validated({ body: MfaDisableRequestSchema }, async ({ body }, _ctx, req, res) => {
      await mfa.disable(req.auth!, body, requestMeta(req));
      res.status(204).end();
    }),
  );

  // ------------------------------------------------------- password reset (P1-03)

  router.post(
    '/auth/password/forgot',
    validated({ body: ForgotPasswordRequestSchema }, async ({ body }, _ctx, req, res) => {
      const mail = await passwordReset.request(body.email, requestMeta(req));
      // Same answer whether or not the address has an account; the e-mail goes out after
      // the response, so its timing doesn't tell either.
      res.status(202).end();
      if (mail) {
        sendResetMail(mail).catch((err: unknown) => {
          req.log.error({ err }, 'Sending the password-reset e-mail failed');
        });
      }
    }),
  );

  router.post(
    '/auth/password/reset',
    validated({ body: ResetPasswordRequestSchema }, async ({ body }, _ctx, req, res) => {
      await passwordReset.reset(body, requestMeta(req));
      res.status(204).end();
    }),
  );

  // Portal invitation (P5b-12): the link's token sets the member's first password.
  if (invitations)
    router.post(
      '/auth/invitation/accept',
      validated({ body: AcceptInvitationRequestSchema }, async ({ body }, _ctx, req, res) => {
        const out = await invitations.accept(body, requestMeta(req));
        res.json(AcceptInvitationResponseSchema.parse(out));
      }),
    );

  return router;
}

export { HttpAppError };
