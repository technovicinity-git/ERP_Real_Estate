// Plumbing shared by the HR services and hooks: errors in the API's shapes, the audit entry of a
// service-made change, and the structural shapes of the engine's hook contexts (the module
// doesn't depend on erp-api).
import { AppError } from '@nexus/contracts';
import { auditLog, type RepoContext } from '@nexus/db';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
  children?: Record<string, Record<string, unknown>[]>;
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
  afterCreate?(ctx: EntityHookContext): Promise<void> | void;
  afterUpdate?(ctx: EntityHookContext): Promise<void> | void;
}

/** A workflow transition's service hook (the engine has written the new state already). */
export interface TransitionHookContext {
  repo: RepoContext;
  entity: string;
  recordId: string;
  record: Record<string, unknown>;
  workflow: string;
  transition: string;
  comment: string | null;
}

export const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });

export const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

/** The value after this save: what the request sets, else what the record had. */
export const valueOf = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
export const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
export const idOf = (ctx: EntityHookContext) => str(ctx.previous?.['id']) ?? str(ctx.record['id']);

export function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

/** The audit entry of a change the service makes (approval applying an event, an adjustment…). */
export async function audit(
  repo: RepoContext,
  action: 'create' | 'update' | 'transition',
  entity: string,
  recordId: string,
  after: Record<string, unknown>,
  before: Record<string, unknown> | null = null,
) {
  await repo.tx.insert(auditLog).values({
    tenantId: repo.tenantId,
    companyId: repo.companyId,
    userId: repo.userId,
    action,
    entity,
    recordId,
    before,
    after,
    diff: null,
    ip: repo.meta?.ip ?? null,
    userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
    requestId: repo.meta?.requestId ?? null,
  });
}
