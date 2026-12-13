// The bridge from a request to the repository (docs/02 §3, 06 §1.2, P1-05): one tenant
// transaction per service operation, carrying who is working, in which company, which rows
// their permission reaches (RBAC row scope) and which fields they may write. Services and
// routes get transactions only through `inTransaction`, so business tables are never read or
// written outside the repository's scoping, locking and audit (AGENTS.md §3 rules 3–4).
import { AppError } from '@nexus/contracts';
import {
  assertWritable,
  type EffectivePermissions,
  fieldAccess,
  scopeFilter,
} from '@nexus/core-auth';
import { type Database, type RepoContext, type Transaction, withTenant } from '@nexus/db';
import type { Request } from 'express';

import type { Ctx } from './context.js';

export interface RepoAccessOptions {
  /** The permission whose data scope limits the rows (e.g. `re.unit.read`). */
  permission?: string;
  /** Entity key for field-level write checks (e.g. `re.unit`). */
  entity?: string;
  /** Read across all the user's companies (consolidated views). */
  allCompanies?: boolean;
}

/**
 * A `RepoContext` for one transaction. Pure: the caller passes the effective permissions it
 * already loaded. Without a permission there is no row scope — only for system work.
 */
export function repoContext(
  ctx: Pick<Ctx, 'tenantId' | 'companyId' | 'companyIds' | 'user' | 'requestId'>,
  tx: Transaction,
  access: EffectivePermissions | null,
  options: RepoAccessOptions = {},
  meta: { ip: string | null; userAgent: string | null } = { ip: null, userAgent: null },
): RepoContext {
  if (!ctx.tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  if ((options.permission || options.entity) && !access) {
    throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
  }
  const fields = options.entity && access ? fieldAccess(access, options.entity) : null;
  return {
    tx,
    tenantId: ctx.tenantId,
    companyId: ctx.companyId,
    companyIds: ctx.companyIds,
    userId: ctx.user?.id ?? null,
    ...(options.permission && access ? { scope: scopeFilter(access, options.permission) } : {}),
    ...(options.allCompanies ? { allCompanies: true } : {}),
    ...(fields ? { assertWritable: (input) => assertWritable(input, fields) } : {}),
    meta: { ...meta, requestId: ctx.requestId },
  };
}

/** Runs `fn` in one tenant transaction with the request's repository context. */
export async function inTransaction<T>(
  req: Request,
  db: Database,
  options: RepoAccessOptions,
  fn: (repo: RepoContext) => Promise<T>,
): Promise<T> {
  const ctx = req.ctx;
  if (!ctx.tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  const access = options.permission || options.entity ? await ctx.access() : null;
  const meta = { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
  return withTenant({ db, tenantId: ctx.tenantId }, (tx) =>
    fn(repoContext(ctx, tx, access, options, meta)),
  );
}
