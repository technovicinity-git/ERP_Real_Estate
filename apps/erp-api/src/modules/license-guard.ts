// API license guard (docs/05 §3.3, P3-05): every write asks the license; read-only mode answers
// 402 LICENSE_READONLY (view, report and export still work). Signing in and out always works.
// One of several guards — the repository write path and the worker check too.
import type { RuntimeLicense } from '@nexus/licensing';
import type { RequestHandler } from 'express';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function licenseGuard(license: Pick<RuntimeLicense, 'assertActive'>): RequestHandler {
  return (req, _res, next) => {
    // Auth routes stay open: users must be able to sign in, verify MFA and sign out.
    if (req.path.startsWith('/auth/')) return next();
    license.assertActive(UNSAFE.has(req.method) ? 'write' : 'read');
    next();
  };
}
