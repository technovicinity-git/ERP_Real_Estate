// Permissions in the request pipeline (docs/09 §2.8): after authentication, `req.ctx.access()`
// loads the user's effective permissions for the request's company (cached, memoized per
// request); `requirePermission` guards routes. UI hiding is only a convenience — the API
// always checks.
import { AppError } from '@nexus/contracts';
import { can, type CanOptions, type EffectivePermissions, isCoveredBy } from '@nexus/core-auth';
import type { RequestHandler } from 'express';

import type { PermissionService } from './permission-service.js';

export function permissionContext(service: PermissionService): RequestHandler {
  return (req, _res, next) => {
    const ctx = req.ctx;
    const session = req.auth;
    if (session?.stage === 'full' && ctx.tenantId && ctx.user && ctx.companyId) {
      const { tenantId, companyId } = ctx;
      const userId = ctx.user.id;
      const viewAs = ctx.viewAs;
      const load = async (): Promise<EffectivePermissions> => {
        const theirs = await service.forUser(tenantId, userId, companyId);
        if (viewAs) {
          // Re-checked on every request: if the administrator's own access shrank, view-as
          // ends instead of showing more than they may see (P1-04c).
          const own = await service.forUser(tenantId, viewAs.byUserId, companyId);
          if (!isCoveredBy(theirs, own).covered) {
            throw new AppError(
              'VIEW_AS_ENDED',
              'Your access changed, so viewing as this user has ended. Stop viewing to continue.',
            );
          }
        }
        return theirs;
      };
      let loaded: Promise<EffectivePermissions> | undefined;
      ctx.access = () => (loaded ??= load());
      ctx.can = async (key, options) => {
        const eff = await ctx.access();
        if (!eff) return false;
        const evaluator = service.evaluator;
        return can(eff, key, { ...options, ...(evaluator ? { evaluator } : {}) }).allowed;
      };
    }
    next();
  };
}

/** 403 FORBIDDEN unless the user holds `key` (with its conditions, limit and time window). */
export function requirePermission(
  key: string,
  options: (req: Parameters<RequestHandler>[0]) => CanOptions = () => ({}),
): RequestHandler {
  const leaksData = /\.(export|print)$/.test(key);
  return async (req, _res, next) => {
    // View-as is for looking only: data leaving the screen (exports, prints) is refused.
    if (req.ctx.viewAs && leaksData) {
      throw new AppError('VIEW_AS_READ_ONLY', 'Exports and prints are off while viewing as a user');
    }
    if (!(await req.ctx.can(key, options(req)))) {
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    }
    next();
  };
}
