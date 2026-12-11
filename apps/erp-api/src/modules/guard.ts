// Route guard for module and feature routes (04 §3.3 "API" row, P2-03): a path owned by a
// deselected module/feature answers 402 MODULE_NOT_LICENSED even though its router is not
// mounted; a read-only one (deselected with its data kept) accepts only reads.
import { AppError } from '@nexus/contracts';
import type { ModuleSet } from '@nexus/core-metadata';
import type { RequestHandler } from 'express';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function moduleRouteGuard(modules: ModuleSet): RequestHandler {
  return (req, _res, next) => {
    const mode = modules.routeMode(req.path);
    if (mode === null || mode === 'active') return next();
    if (mode === 'readonly') {
      if (READS.has(req.method)) return next();
      return next(new AppError('LICENSE_READONLY', 'This feature is read-only for your company'));
    }
    return next(new AppError('MODULE_NOT_LICENSED', 'This feature is not part of your license'));
  };
}
