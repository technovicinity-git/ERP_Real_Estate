// Repository base (docs/02 §3, 06 §1.2, AGENTS.md §3 rules 2–4, P1-05): the one way business
// tables are read and written. Every call runs inside the caller's `withTenant` transaction and
// adds, on top of tenant RLS:
//   - tenant + company scope (company-scoped tables: the request's company, fail closed),
//   - the RBAC row scope (`scopeToSql` of the user's `scopeFilter` predicate),
//   - soft delete (`deleted_at is null` unless asked),
// and every write:
//   - sets the system columns itself (id, tenant, company, created/updated, version),
//   - checks the optimistic lock (`version`; stale → 409 VERSION_CONFLICT),
//   - merges and checks custom fields (`cf`),
//   - writes ONE audit row (before / after / diff of the changed fields) in the same transaction.
// Rows outside the caller's scope are "not found" (404), never "forbidden": no existence leak.
import { createHash } from 'node:crypto';

import { AppError, type ErrorDetail, type ScopePredicate } from '@nexus/contracts';
import {
  and,
  type AnyColumn,
  count,
  eq,
  getTableColumns,
  inArray,
  isNull,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

import { newId } from './ids.js';
import { auditLog } from './schema/core.js';
import { type ScopeColumns, scopeToSql } from './scope.js';
import type { Transaction } from './tenant.js';
import { assertWriteAllowed } from './write-guard.js';

// ------------------------------------------------------------------ types

/** Who is working, where, and what they may reach — built per request (erp-api `repoContext`). */
export interface RepoContext {
  /** From `withTenant`: one service operation = one transaction. */
  tx: Transaction;
  tenantId: string;
  /** The request's company (X-Company-Id). Required for company-scoped tables. */
  companyId: string | null;
  /** Companies the user may access; `allCompanies` reads span these. */
  companyIds: readonly string[];
  /** The acting user; null for system work (jobs, seeds). */
  userId: string | null;
  /** RBAC row scope (`scopeFilter(access, key)`); absent = system code, no row filter. */
  scope?: ScopePredicate;
  /** Read across `companyIds` instead of the current company (consolidated views). */
  allCompanies?: boolean;
  /**
   * Field-level write check (`assertWritable` bound to the user's field access). Receives the
   * written fields by column name; custom fields as `cf: {…}` (checked as `cf.<name>`).
   */
  assertWritable?: (fields: Record<string, unknown>) => void;
  meta?: { ip: string | null; userAgent: string | null; requestId: string | null };
}

export type CfMode = 'insert' | 'update';
/** Validates custom field values (P2-05 plugs metadata validation in); throw AppError. */
export type CfValidator = (cf: Record<string, unknown>, mode: CfMode) => void;

/** A table built with `standardColumns()` (06 §1). */
export type StandardTable = PgTable & {
  id: AnyColumn;
  tenantId: AnyColumn;
  createdAt: AnyColumn;
  createdBy: AnyColumn;
  updatedAt: AnyColumn;
  updatedBy: AnyColumn;
  version: AnyColumn;
  deletedAt: AnyColumn;
  cf: AnyColumn;
};

/** Columns only the repository writes. */
const SYSTEM_FIELDS = [
  'id',
  'tenantId',
  'companyId',
  'createdAt',
  'createdBy',
  'updatedAt',
  'updatedBy',
  'version',
  'deletedAt',
] as const;
type SystemField = (typeof SYSTEM_FIELDS)[number];

export type Row<T extends StandardTable> = T['$inferSelect'];
export type InsertValues<T extends StandardTable> = Omit<T['$inferInsert'], SystemField>;
export type Changes<T extends StandardTable> = Partial<Omit<T['$inferInsert'], SystemField>>;

export interface RepositoryConfig<T extends StandardTable> {
  table: T;
  /** Entity key (`re.unit`): the audit entity and the field-access entity. */
  entity: string;
  /**
   * Columns the row scopes filter on. `owner` defaults to `created_by`; `company` is added for
   * company-scoped tables.
   */
  scopeColumns?: Omit<ScopeColumns, 'company'>;
  cfValidator?: CfValidator;
  /**
   * Columns (snake_case names) never written to the audit log in clear — e.g. sealed secrets. The
   * audit shows a short fingerprint instead, so a change is still visible.
   */
  redactColumns?: readonly string[];
}

export interface ListOptions {
  where?: SQL;
  orderBy?: SQL | SQL[];
  limit?: number;
  offset?: number;
  includeDeleted?: boolean;
}

// ---------------------------------------------------------------- helpers

export const CF_KEY = /^[a-z][a-z0-9_]{0,62}$/;
export const CF_MAX_BYTES = 64 * 1024;

const UNIQUE_VIOLATION = '23505';
const FK_VIOLATION = '23503';

/** `[redacted:1a2b3c4d]` for a set value (changes when the value changes), null when unset. */
function fingerprint(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return `[redacted:${createHash('sha256').update(text).digest('hex').slice(0, 8)}]`;
}

function pgCode(error: unknown): string | undefined {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

function invalid(details: ErrorDetail[]): AppError {
  return new AppError('VALIDATION_FAILED', details[0]?.message ?? 'Invalid input', { details });
}

/** JSON-safe value for the audit log: dates as ISO strings; numeric stays a string. */
function jsonSafe(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  return value;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks custom field values (06 §1.2): object, key names, JSON values, size. */
export function checkCf(cf: unknown, path = 'cf'): Record<string, unknown> {
  if (!isPlainObject(cf))
    throw invalid([{ path, code: 'invalid', message: 'cf must be an object' }]);
  const details: ErrorDetail[] = [];
  for (const [key, value] of Object.entries(cf)) {
    if (!CF_KEY.test(key)) {
      details.push({
        path: `${path}.${key}`,
        code: 'invalid_key',
        message: `Bad custom field "${key}"`,
      });
    } else if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
      details.push({ path: `${path}.${key}`, code: 'invalid', message: 'Not a JSON value' });
    } else if (typeof value === 'number' && !Number.isFinite(value)) {
      details.push({ path: `${path}.${key}`, code: 'invalid', message: 'Not a finite number' });
    }
  }
  if (details.length) throw invalid(details);
  if (Buffer.byteLength(JSON.stringify(cf), 'utf8') > CF_MAX_BYTES) {
    throw invalid([{ path, code: 'too_big', message: 'Custom fields are larger than 64 KB' }]);
  }
  return cf;
}

/** `{a: 1, b: 2}` + `{b: null, c: 3}` → `{a: 1, c: 3}` (merge patch; null removes). */
export function mergeCf(
  current: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/**
 * The changed fields between two audit snapshots, `{field: {from, to}}`; custom fields as
 * `cf.<key>`. System columns that change on every write are left out.
 */
export function auditDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const skip = new Set(['updated_at', 'updated_by', 'version', 'cf']);
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (skip.has(key)) continue;
    if (!same(before[key] ?? null, after[key] ?? null)) {
      diff[key] = { from: before[key] ?? null, to: after[key] ?? null };
    }
  }
  const cfBefore = (before['cf'] ?? {}) as Record<string, unknown>;
  const cfAfter = (after['cf'] ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(cfBefore), ...Object.keys(cfAfter)])) {
    if (!same(cfBefore[key] ?? null, cfAfter[key] ?? null)) {
      diff[`cf.${key}`] = { from: cfBefore[key] ?? null, to: cfAfter[key] ?? null };
    }
  }
  return diff;
}

// ------------------------------------------------------------- repository

export interface Repository<T extends StandardTable> {
  readonly entity: string;
  findById(
    ctx: RepoContext,
    id: string,
    options?: { includeDeleted?: boolean },
  ): Promise<Row<T> | null>;
  /** Like `findById`, but a missing (or out-of-scope) row is 404 NOT_FOUND. */
  getById(ctx: RepoContext, id: string, options?: { includeDeleted?: boolean }): Promise<Row<T>>;
  list(ctx: RepoContext, options?: ListOptions): Promise<{ rows: Row<T>[]; total: number }>;
  /** `options.id`: a pre-generated id (e.g. bound into a sealed secret); default a new UUIDv7. */
  insert(ctx: RepoContext, values: InsertValues<T>, options?: { id?: string }): Promise<Row<T>>;
  update(
    ctx: RepoContext,
    id: string,
    expectedVersion: number,
    changes: Changes<T>,
  ): Promise<Row<T>>;
  softDelete(ctx: RepoContext, id: string, expectedVersion: number): Promise<Row<T>>;
  restore(ctx: RepoContext, id: string, expectedVersion: number): Promise<Row<T>>;
}

export function defineRepository<T extends StandardTable>(
  config: RepositoryConfig<T>,
): Repository<T> {
  const { table, entity } = config;
  /** The table as a plain PgTable for selects (the generic type confuses drizzle's checks). */
  const source: PgTable = table;
  const columns = getTableColumns(table) as Record<string, PgColumn>;
  const col = (key: string) => columns[key]!;
  const companyColumn = columns['companyId'];
  // `own`/`team` filter on the row's owner: `created_by` unless the table names another.
  const scopeColumns: ScopeColumns = {
    owner: columns['createdBy']!,
    ...config.scopeColumns,
    ...(companyColumn ? { company: companyColumn } : {}),
  };
  const redacted = new Set(config.redactColumns ?? []);
  /** Table snapshot keyed by column name (snake_case), JSON-safe — for audit and field checks. */
  const snapshot = (row: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => {
        const name = columns[key]?.name ?? key;
        return [name, redacted.has(name) ? fingerprint(value) : jsonSafe(value)];
      }),
    );
  const byColumnName = (values: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(values).map(([key, v]) => [columns[key]?.name ?? key, v]));

  const filters = (ctx: RepoContext, includeDeleted = false): SQL[] => {
    const out: SQL[] = [eq(col('tenantId'), ctx.tenantId)];
    if (companyColumn) {
      if (ctx.allCompanies) {
        // Company books only: fund books are never consolidated (accounting.md §1.1).
        out.push(
          ctx.companyIds.length
            ? sql`${inArray(companyColumn, [...ctx.companyIds])} and ${companyColumn} not in (select c.id from companies c where c.kind = 'fund')`
            : sql`false`,
        );
      } else {
        if (!ctx.companyId) {
          throw new AppError('BAD_REQUEST', `Choose a company to work with ${entity}`);
        }
        out.push(eq(companyColumn, ctx.companyId));
      }
    }
    if (!includeDeleted) out.push(isNull(col('deletedAt')));
    if (ctx.scope) out.push(scopeToSql(ctx.scope, scopeColumns));
    return out;
  };

  const notFound = () => new AppError('NOT_FOUND', 'Record not found');

  /** Maps Postgres constraint errors to API errors (the transaction is aborted anyway). */
  async function guarded<R>(fn: () => Promise<R>): Promise<R> {
    try {
      return await fn();
    } catch (error) {
      const code = pgCode(error);
      if (code === UNIQUE_VIOLATION) {
        throw new AppError('DUPLICATE', 'Another record already has this value', {
          details: [{ path: entity, code: 'duplicate', message: 'Already in use' }],
        });
      }
      if (code === FK_VIOLATION) {
        throw new AppError('INVALID_STATE', 'A referenced record is missing or still in use', {
          details: [{ path: entity, code: 'reference', message: 'Reference' }],
        });
      }
      throw error;
    }
  }

  async function audit(
    ctx: RepoContext,
    action: 'create' | 'update' | 'delete' | 'restore',
    recordId: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
    companyId: string | null,
  ) {
    await ctx.tx.insert(auditLog).values({
      tenantId: ctx.tenantId,
      companyId,
      userId: ctx.userId,
      action,
      entity,
      recordId,
      before,
      after,
      diff: before && after ? auditDiff(before, after) : null,
      ip: ctx.meta?.ip ?? null,
      userAgent: ctx.meta?.userAgent?.slice(0, 512) ?? null,
      requestId: ctx.meta?.requestId ?? null,
    });
  }

  function rejectSystemFields(values: Record<string, unknown>) {
    const bad = Object.keys(values).filter((k) => (SYSTEM_FIELDS as readonly string[]).includes(k));
    if (bad.length) {
      throw invalid(
        bad.map((k) => ({ path: k, code: 'read_only', message: `${k} is set by the system` })),
      );
    }
  }

  async function lockRow(ctx: RepoContext, id: string, includeDeleted: boolean) {
    const [row] = (await ctx.tx
      .select()
      .from(source)
      .where(and(eq(col('id'), id), ...filters(ctx, includeDeleted)))
      .for('update')) as Record<string, unknown>[];
    if (!row) throw notFound();
    return row;
  }

  function checkVersion(row: Record<string, unknown>, expected: number) {
    if (row['version'] !== expected) {
      throw new AppError(
        'VERSION_CONFLICT',
        'Someone else changed this record. Reload it and try again.',
        {
          details: [
            {
              path: 'version',
              code: 'stale',
              message: `currentVersion=${String(row['version'])}`,
            },
          ],
        },
      );
    }
  }

  /** Writes `set` to a locked row at `expected`, bumping version; returns the new row. */
  async function writeRow(
    ctx: RepoContext,
    id: string,
    expected: number,
    set: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const [row] = (await guarded(() =>
      ctx.tx
        .update(table)
        .set({
          ...set,
          updatedAt: new Date(),
          updatedBy: ctx.userId,
          version: sql`${col('version')} + 1`,
        } as never)
        .where(and(eq(col('id'), id), eq(col('version'), expected)))
        .returning(),
    )) as Record<string, unknown>[];
    // The row is locked FOR UPDATE, so this only fails if the lock was skipped (belt and braces).
    if (!row) throw new AppError('VERSION_CONFLICT', 'Someone else changed this record');
    return row;
  }

  const repo: Repository<T> = {
    entity,

    async findById(ctx, id, options = {}) {
      const [row] = await ctx.tx
        .select()
        .from(source)
        .where(and(eq(col('id'), id), ...filters(ctx, options.includeDeleted)))
        .limit(1);
      return (row as Row<T> | undefined) ?? null;
    },

    async getById(ctx, id, options = {}) {
      const row = await repo.findById(ctx, id, options);
      if (!row) throw notFound();
      return row;
    },

    async list(ctx, options = {}) {
      const where = and(...filters(ctx, options.includeDeleted), options.where);
      const query = ctx.tx
        .select()
        .from(source)
        .where(where)
        .orderBy(
          ...(options.orderBy
            ? Array.isArray(options.orderBy)
              ? options.orderBy
              : [options.orderBy]
            : [col('id')]),
        )
        .limit(Math.min(options.limit ?? 50, 1000))
        .offset(options.offset ?? 0);
      const [rows, [totals]] = await Promise.all([
        query,
        ctx.tx
          .select({ n: count() })
          .from(table as PgTable)
          .where(where),
      ]);
      return { rows: rows, total: totals?.n ?? 0 };
    },

    async insert(ctx, values, options = {}) {
      assertWriteAllowed(entity, 'insert');
      const input = values as Record<string, unknown>;
      rejectSystemFields(input);
      if (companyColumn && !ctx.companyId) {
        throw new AppError('BAD_REQUEST', `Choose a company to create ${entity}`);
      }
      const cf = checkCf(input['cf'] ?? {});
      config.cfValidator?.(cf, 'insert');
      ctx.assertWritable?.(byColumnName({ ...input, ...(input['cf'] ? { cf } : {}) }));
      const now = new Date();
      const [row] = (await guarded(() =>
        ctx.tx
          .insert(table)
          .values({
            ...input,
            cf,
            id: options.id ?? newId(),
            tenantId: ctx.tenantId,
            ...(companyColumn ? { companyId: ctx.companyId } : {}),
            createdAt: now,
            createdBy: ctx.userId,
            updatedAt: now,
            updatedBy: ctx.userId,
            version: 1,
            deletedAt: null,
          } as never)
          .returning(),
      )) as Record<string, unknown>[];
      const created = row!;
      await audit(
        ctx,
        'create',
        String(created['id']),
        null,
        snapshot(created),
        (created['companyId'] as string | undefined) ?? null,
      );
      return created;
    },

    async update(ctx, id, expectedVersion, changes) {
      assertWriteAllowed(entity, 'update');
      const input = changes as Record<string, unknown>;
      rejectSystemFields(input);
      const current = await lockRow(ctx, id, false);
      checkVersion(current, expectedVersion);
      const set: Record<string, unknown> = { ...input };
      if (input['cf'] !== undefined) {
        const patch = checkCf(input['cf']);
        const merged = checkCf(mergeCf(current['cf'] as Record<string, unknown>, patch));
        config.cfValidator?.(merged, 'update');
        set['cf'] = merged;
      }
      ctx.assertWritable?.(byColumnName(input));
      // Nothing actually changes → no write, no version bump, no audit.
      const changed = Object.entries(set).some(
        ([k, v]) => JSON.stringify(jsonSafe(v)) !== JSON.stringify(jsonSafe(current[k])),
      );
      if (!changed) return current;
      const updated = await writeRow(ctx, id, expectedVersion, set);
      await audit(
        ctx,
        'update',
        id,
        snapshot(current),
        snapshot(updated),
        (updated['companyId'] as string | undefined) ?? null,
      );
      return updated;
    },

    async softDelete(ctx, id, expectedVersion) {
      assertWriteAllowed(entity, 'delete');
      const current = await lockRow(ctx, id, false);
      checkVersion(current, expectedVersion);
      const updated = await writeRow(ctx, id, expectedVersion, { deletedAt: new Date() });
      await audit(
        ctx,
        'delete',
        id,
        snapshot(current),
        snapshot(updated),
        (updated['companyId'] as string | undefined) ?? null,
      );
      return updated;
    },

    async restore(ctx, id, expectedVersion) {
      assertWriteAllowed(entity, 'restore');
      const current = await lockRow(ctx, id, true);
      if (current['deletedAt'] === null) {
        throw new AppError('INVALID_STATE', 'This record is not deleted');
      }
      checkVersion(current, expectedVersion);
      const updated = await writeRow(ctx, id, expectedVersion, { deletedAt: null });
      await audit(
        ctx,
        'restore',
        id,
        snapshot(current),
        snapshot(updated),
        (updated['companyId'] as string | undefined) ?? null,
      );
      return updated;
    },
  };
  return repo;
}
