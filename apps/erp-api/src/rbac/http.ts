// Permissions in the request pipeline (docs/09 §2.8): after authentication, `req.ctx.access()`
// loads the user's effective permissions for the request's company (cached, memoized per
// request); `requirePermission` guards routes. UI hiding is only a convenience — the API
// always checks.
import { AppError } from '@nexus/contracts';
import { can, type CanOptions, type EffectivePermissions } from '@nexus/core-auth';
import type { RequestHandler } from 'express';

import type { PermissionService } from './permission-service.js';

export function permissionContext(service: PermissionService): RequestHandler {
  return (req, _res, next) => {
    const ctx = req.ctx;
    const session = req.auth;
    if (session?.stage === 'full' && ctx.tenantId && ctx.user && ctx.companyId) {
      const { tenantId, companyId } = ctx;
      const userId = ctx.user.id;
      let loaded: Promise<EffectivePermissions> | undefined;
      ctx.access = () => (loaded ??= service.forUser(tenantId, userId, companyId));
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
  return async (req, _res, next) => {
    if (!(await req.ctx.can(key, options(req)))) {
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    }
    next();
  };
}
