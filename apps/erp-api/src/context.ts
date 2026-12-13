// Request context (`ctx`) passed through every call (docs/02-ARCHITECTURE.md §3).
// P0-05 fills request-level fields. Auth fills tenant/user/permissions (P1-02); the
// repository layer gets its transaction through `inTransaction` (repo-context.ts, P1-05).
import { AppError, DEFAULT_TIME_ZONE } from '@nexus/contracts';
import type { CanOptions, EffectivePermissions } from '@nexus/core-auth';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

export type Locale = 'en' | 'bn';

export interface CtxUser {
  id: string;
  username: string;
}

export interface Ctx {
  requestId: string;
  locale: Locale;
  /** IANA time zone for display and "today" (AGENTS.md §3 rule 6). */
  tz: string;
  /** Set by auth (P1-02). */
  tenantId: string | null;
  /** From `X-Company-Id`; auth checks it against the user's companies (P1-02). */
  companyId: string | null;
  /** Every company the session may work in (repository `allCompanies` reads, P1-05). */
  companyIds: readonly string[];
  branchIds: readonly string[];
  user: CtxUser | null;
  /** The session behind the request (P1-02); null on public routes. */
  sessionId: string | null;
  /**
   * Set while an administrator views as `user` (P1-04c): reads are the user's, writes are
   * refused. `byUserId` is the administrator — the person accountable.
   */
  viewAs: { byUserId: string; byUsername: string } | null;
  /**
   * The user's effective permissions in `companyId` (09 §2.8), loaded on first use and then
   * memoized for the request. null without a signed-in, fully verified session and a company.
   */
  access: () => Promise<EffectivePermissions | null>;
  /** `can()` against `access()` with the configured condition evaluator (P1-04). */
  can: (key: string, options?: CanOptions) => Promise<boolean>;
  /** Child logger bound to the request id. */
  log: Logger;
}

declare global {
  // Express merges its Request type from this global namespace.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      ctx: Ctx;
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `bn`, `bn-BD`, `bn-BD,en;q=0.8` → `bn`; anything else → `en` (07 §1). */
export function parseLocale(header: string | undefined): Locale {
  const first = header?.split(',')[0]?.trim().toLowerCase() ?? '';
  return first === 'bn' || first.startsWith('bn-') ? 'bn' : 'en';
}

export function ctxMiddleware(): RequestHandler {
  return (req, _res, next) => {
    const companyHeader = req.get('x-company-id');
    if (companyHeader !== undefined && !UUID.test(companyHeader)) {
      throw new AppError('BAD_REQUEST', 'X-Company-Id must be a company id (UUID)');
    }
    req.ctx = {
      requestId: req.requestId,
      locale: parseLocale(req.get('accept-language')),
      tz: DEFAULT_TIME_ZONE,
      tenantId: null,
      companyId: companyHeader ?? null,
      companyIds: [],
      branchIds: [],
      user: null,
      sessionId: null,
      viewAs: null,
      access: () => Promise.resolve(null),
      can: () => Promise.resolve(false),
      log: req.log,
    };
    next();
  };
}
