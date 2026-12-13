// Audit log viewer (docs/09 §6, 07 §4.6, P1-06): newest first, filtered, cursor-paged (07 §1),
// limited by the caller's `core.audit.read` data scope — `own` = what they did themselves,
// `company` = rows of the current company, `all` = everything (company-less rows such as
// sign-ins only with `all`). A time window (default: the last 30 days) keeps the query on a few
// monthly partitions.
import {
  AppError,
  type AuditEntry,
  type AuditLogQuery,
  type AuditLogResponse,
  type ScopePredicate,
} from '@nexus/contracts';
import { type EffectivePermissions, scopeFilter } from '@nexus/core-auth';
import { auditLog, companies, type Database, scopeToSql, users, withTenant } from '@nexus/db';
import { and, desc, eq, gte, inArray, lte, type SQL, sql } from 'drizzle-orm';

const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** Opaque keyset cursor: the last row's exact `at` (as Postgres text, microseconds kept) and id. */
export function encodeCursor(at: string, id: number): string {
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { at: string; id: number } {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const bar = text.lastIndexOf('|');
  const at = text.slice(0, bar);
  const id = Number(text.slice(bar + 1));
  if (bar < 1 || !Number.isSafeInteger(id) || id < 0 || Number.isNaN(Date.parse(at))) {
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor', {
      details: [{ path: 'query.cursor', code: 'invalid', message: 'Invalid cursor' }],
    });
  }
  return { at, id };
}

/**
 * Audit rows have a user and a company, no branch/project/party: those scopes reach the
 * current company's rows (like the users list), so a scope never fails on a missing column.
 */
function auditScope(predicate: ScopePredicate, companyId: string): ScopePredicate {
  if (predicate.kind !== 'any') return predicate;
  return {
    kind: 'any',
    terms: predicate.terms.map((t) =>
      t.kind === 'branch' || t.kind === 'project' || t.kind === 'self'
        ? { kind: 'company', companyId }
        : t,
    ),
  };
}

const columns = {
  id: auditLog.id,
  at: auditLog.at,
  cursorAt: sql<string>`${auditLog.at}::text`,
  action: auditLog.action,
  entity: auditLog.entity,
  recordId: auditLog.recordId,
  companyId: auditLog.companyId,
  companyName: companies.name,
  userId: auditLog.userId,
  userName: users.fullName,
  ip: auditLog.ip,
  userAgent: auditLog.userAgent,
  requestId: auditLog.requestId,
  before: auditLog.before,
  after: auditLog.after,
  diff: auditLog.diff,
};

type AuditRow = {
  id: number;
  at: Date;
  action: string;
  entity: string | null;
  recordId: string | null;
  companyId: string | null;
  companyName: string | null;
  userId: string | null;
  userName: string | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  before: unknown;
  after: unknown;
  diff: unknown;
};

function toEntry(r: AuditRow): AuditEntry {
  return {
    id: r.id,
    at: r.at.toISOString(),
    action: r.action,
    entity: r.entity,
    recordId: r.recordId,
    company: r.companyId ? { id: r.companyId, name: r.companyName ?? '' } : null,
    user: r.userId ? { id: r.userId, fullName: r.userName ?? '' } : null,
    ip: r.ip,
    userAgent: r.userAgent,
    requestId: r.requestId,
    before: r.before,
    after: r.after,
    diff: r.diff,
  };
}

export class AuditQueries {
  constructor(
    private readonly db: Database,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private scope(caller: EffectivePermissions, companyId: string): SQL {
    return scopeToSql(auditScope(scopeFilter(caller, 'core.audit.read'), companyId), {
      owner: auditLog.userId,
      company: auditLog.companyId,
    });
  }

  async list(
    tenantId: string,
    companyId: string,
    caller: EffectivePermissions,
    query: AuditLogQuery,
  ): Promise<AuditLogResponse> {
    const from = query.from
      ? new Date(query.from)
      : new Date(this.now().getTime() - DEFAULT_WINDOW_MS);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const where = and(
      eq(auditLog.tenantId, tenantId),
      gte(auditLog.at, from),
      query.to ? lte(auditLog.at, new Date(query.to)) : undefined,
      query.action ? inArray(auditLog.action, query.action) : undefined,
      query.entity ? eq(auditLog.entity, query.entity) : undefined,
      query.recordId ? eq(auditLog.recordId, query.recordId) : undefined,
      query.userId ? eq(auditLog.userId, query.userId) : undefined,
      query.companyId ? eq(auditLog.companyId, query.companyId) : undefined,
      cursor
        ? sql`(${auditLog.at}, ${auditLog.id}) < (${cursor.at}::timestamptz, ${cursor.id}::bigint)`
        : undefined,
      this.scope(caller, companyId),
    );
    const rows = (await withTenant({ db: this.db, tenantId }, (tx) =>
      tx
        .select(columns)
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.userId))
        .leftJoin(companies, eq(companies.id, auditLog.companyId))
        .where(where)
        .orderBy(desc(auditLog.at), desc(auditLog.id))
        .limit(query.limit + 1),
    )) as (AuditRow & { cursorAt: string })[];
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      data: page.map(toEntry),
      meta: {
        nextCursor: rows.length > query.limit && last ? encodeCursor(last.cursorAt, last.id) : null,
      },
    };
  }

  /** One entry within the caller's scope; outside it → 404 (no existence leak). */
  async get(
    tenantId: string,
    companyId: string,
    caller: EffectivePermissions,
    id: number,
  ): Promise<AuditEntry> {
    const [row] = (await withTenant({ db: this.db, tenantId }, (tx) =>
      tx
        .select(columns)
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.userId))
        .leftJoin(companies, eq(companies.id, auditLog.companyId))
        .where(
          and(eq(auditLog.id, id), eq(auditLog.tenantId, tenantId), this.scope(caller, companyId)),
        )
        .limit(1),
    )) as AuditRow[];
    if (!row) throw new AppError('NOT_FOUND', 'Audit entry not found');
    return toEntry(row);
  }
}
