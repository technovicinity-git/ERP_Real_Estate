// Repository for METADATA entities (P2-07): the same guarantees as `defineRepository` (tenant +
// company scope, RBAC row scope, soft delete, optimistic lock, cf merge + checks, field-write
// check, one audit row with a diff per write, Postgres error mapping) for tables known only at
// runtime — custom `x_` tables and base tables described by entity metadata.
// Identifiers come from validated metadata and are always quoted with `sql.identifier`; every
// value is a bind parameter.
import { AppError, type ErrorDetail } from '@nexus/contracts';
import { type SQL, sql } from 'drizzle-orm';

import { newId } from './ids.js';
import { auditDiff, type CfValidator, checkCf, mergeCf, type RepoContext } from './repository.js';
import { auditLog } from './schema/core.js';
import { type ScopeColumns, scopeToSql } from './scope.js';
import { assertWriteAllowed } from './write-guard.js';

const IDENT = /^[a-z][a-z0-9_]{0,62}$/;

export interface DynamicTableConfig {
  /** Audit + field-access entity key (the entity's permissionsKey, e.g. `re.unit`). */
  entity: string;
  table: string;
  companyScoped: boolean;
  /** Business columns this repository may write (snake_case). */
  columns: readonly string[];
  /** Columns holding JSON (written as jsonb). */
  jsonColumns?: readonly string[];
  /** Row-scope columns (`own`/`team` default to created_by). */
  scopeColumns?: { owner?: string; branch?: string; project?: string; party?: string };
  cfValidator?: CfValidator;
}

export type DynamicRow = Record<string, unknown> & { id: string; version: number };

export interface DynamicListOptions {
  where?: SQL;
  orderBy?: SQL[];
  limit?: number;
  offset?: number;
  includeDeleted?: boolean;
  /** Skip the count query (e.g. lookups). */
  noTotal?: boolean;
  /**
   * Count at most this many rows (P9-09): an exact count of millions of rows costs a scan of
   * them all on every page. When reached, `total` is this number and `totalCapped` is true.
   */
  countLimit?: number;
}

export interface DynamicRepository {
  readonly config: DynamicTableConfig;
  /** `"t"` — the alias every query uses (for building `where`/`orderBy`). */
  readonly alias: SQL;
  column(name: string): SQL;
  findById(
    ctx: RepoContext,
    id: string,
    options?: { includeDeleted?: boolean },
  ): Promise<DynamicRow | null>;
  getById(
    ctx: RepoContext,
    id: string,
    options?: { includeDeleted?: boolean },
  ): Promise<DynamicRow>;
  list(
    ctx: RepoContext,
    options?: DynamicListOptions,
  ): Promise<{ rows: DynamicRow[]; total: number; totalCapped?: boolean }>;
  insert(
    ctx: RepoContext,
    values: Record<string, unknown>,
    options?: { id?: string },
  ): Promise<DynamicRow>;
  update(
    ctx: RepoContext,
    id: string,
    expectedVersion: number,
    changes: Record<string, unknown>,
  ): Promise<DynamicRow>;
  softDelete(ctx: RepoContext, id: string, expectedVersion: number): Promise<DynamicRow>;
  restore(ctx: RepoContext, id: string, expectedVersion: number): Promise<DynamicRow>;
}

const SYSTEM = new Set([
  'id',
  'tenant_id',
  'company_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'version',
  'deleted_at',
]);

const invalid = (details: ErrorDetail[]) =>
  new AppError('VALIDATION_FAILED', details[0]?.message ?? 'Invalid input', { details });

const jsonSafe = (value: unknown): unknown =>
  value instanceof Date
    ? value.toISOString()
    : typeof value === 'bigint'
      ? value.toString()
      : value;

const snapshot = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, jsonSafe(v)]));

function pgCode(error: unknown): string | undefined {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

export function dynamicRepository(config: DynamicTableConfig): DynamicRepository {
  for (const name of [
    config.table,
    ...config.columns,
    ...Object.values(config.scopeColumns ?? {}),
  ]) {
    if (!IDENT.test(name)) throw new Error(`Unsafe identifier "${name}"`);
  }
  const alias = sql`${sql.identifier('t')}`;
  const table = sql.identifier(config.table);
  const col = (name: string) => {
    if (!IDENT.test(name)) throw new Error(`Unsafe identifier "${name}"`);
    return sql`${alias}.${sql.identifier(name)}`;
  };
  const writable = new Set(config.columns);
  const jsonColumns = new Set([...(config.jsonColumns ?? []), 'cf']);
  const scopeColumns: ScopeColumns = {
    owner: col(config.scopeColumns?.owner ?? 'created_by'),
    ...(config.scopeColumns?.branch ? { branch: col(config.scopeColumns.branch) } : {}),
    ...(config.scopeColumns?.project ? { project: col(config.scopeColumns.project) } : {}),
    ...(config.scopeColumns?.party ? { party: col(config.scopeColumns.party) } : {}),
    ...(config.companyScoped ? { company: col('company_id') } : {}),
  };
  const notFound = () => new AppError('NOT_FOUND', 'Record not found');

  const filters = (ctx: RepoContext, includeDeleted = false): SQL[] => {
    const out: SQL[] = [sql`${col('tenant_id')} = ${ctx.tenantId}::uuid`];
    if (config.companyScoped) {
      if (ctx.allCompanies) {
        // Consolidated reads span the company books only: fund books (money held for others,
        // accounting.md §1.1) are never consolidated into their company.
        out.push(
          ctx.companyIds.length
            ? sql`${col('company_id')} = any(${sql.param([...ctx.companyIds])}::uuid[]) and ${col('company_id')} not in (select c.id from companies c where c.kind = 'fund')`
            : sql`false`,
        );
      } else {
        if (!ctx.companyId)
          throw new AppError('BAD_REQUEST', `Choose a company to work with ${config.entity}`);
        out.push(sql`${col('company_id')} = ${ctx.companyId}::uuid`);
      }
    }
    if (!includeDeleted) out.push(sql`${col('deleted_at')} is null`);
    if (ctx.scope) out.push(scopeToSql(ctx.scope, scopeColumns));
    return out;
  };

  const valueSql = (name: string, value: unknown): SQL =>
    jsonColumns.has(name)
      ? value === null || value === undefined
        ? sql`null`
        : sql`${JSON.stringify(value)}::jsonb`
      : sql`${value === undefined ? null : (value as never)}`;

  async function guarded<R>(fn: () => Promise<R>): Promise<R> {
    try {
      return await fn();
    } catch (error) {
      const code = pgCode(error);
      if (code === '23505') {
        throw new AppError('DUPLICATE', 'Another record already has this value', {
          details: [{ path: config.entity, code: 'duplicate', message: 'Already in use' }],
        });
      }
      if (code === '23503') {
        throw new AppError('INVALID_STATE', 'A referenced record is missing or still in use', {
          details: [{ path: config.entity, code: 'reference', message: 'Reference' }],
        });
      }
      if (code === '23514') {
        // A table check or a module trigger's rule (the module hook normally says it first).
        throw new AppError('BUSINESS_RULE', 'A value breaks a rule of this record', {
          rule: 'check_violation',
          details: [{ path: config.entity, code: 'check', message: 'Not allowed' }],
        });
      }
      if (code === '22P02' || code === '22003' || code === '22007' || code === '22008') {
        throw new AppError('VALIDATION_FAILED', 'A value has the wrong format', {
          details: [{ path: config.entity, code: 'invalid', message: 'Invalid value' }],
        });
      }
      throw error;
    }
  }

  const run = async (ctx: RepoContext, query: SQL) =>
    (await guarded(() => ctx.tx.execute(query))).rows as DynamicRow[];

  async function audit(
    ctx: RepoContext,
    action: 'create' | 'update' | 'delete' | 'restore',
    recordId: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
  ) {
    const companyId = (after?.['company_id'] ?? before?.['company_id'] ?? null) as string | null;
    await ctx.tx.insert(auditLog).values({
      tenantId: ctx.tenantId,
      companyId,
      userId: ctx.userId,
      action,
      entity: config.entity,
      recordId,
      before,
      after,
      diff: before && after ? auditDiff(before, after) : null,
      ip: ctx.meta?.ip ?? null,
      userAgent: ctx.meta?.userAgent?.slice(0, 512) ?? null,
      requestId: ctx.meta?.requestId ?? null,
    });
  }

  function checkColumns(values: Record<string, unknown>) {
    const bad = Object.keys(values).filter((k) => k !== 'cf' && !writable.has(k));
    if (bad.length) {
      throw invalid(
        bad.map((k) => ({
          path: k,
          code: SYSTEM.has(k) ? 'read_only' : 'unknown_field',
          message: SYSTEM.has(k) ? `${k} is set by the system` : `Unknown field ${k}`,
        })),
      );
    }
  }

  async function lockRow(ctx: RepoContext, id: string, includeDeleted: boolean) {
    const [row] = await run(
      ctx,
      sql`select ${alias}.* from ${table} ${alias} where ${col('id')} = ${id}::uuid and ${sql.join(filters(ctx, includeDeleted), sql` and `)} for update`,
    );
    if (!row) throw notFound();
    return row;
  }

  function checkVersion(row: DynamicRow, expected: number) {
    if (row.version !== expected) {
      throw new AppError(
        'VERSION_CONFLICT',
        'Someone else changed this record. Reload it and try again.',
        {
          details: [
            { path: 'version', code: 'stale', message: `currentVersion=${String(row.version)}` },
          ],
        },
      );
    }
  }

  async function writeRow(
    ctx: RepoContext,
    id: string,
    expected: number,
    set: Record<string, unknown>,
  ) {
    const assignments = Object.entries(set).map(
      ([k, v]) => sql`${sql.identifier(k)} = ${valueSql(k, v)}`,
    );
    const [row] = await run(
      ctx,
      sql`update ${table} ${alias} set ${sql.join(
        [
          ...assignments,
          sql`"updated_at" = now()`,
          sql`"updated_by" = ${ctx.userId}::uuid`,
          sql`"version" = ${alias}."version" + 1`,
        ],
        sql`, `,
      )} where ${col('id')} = ${id}::uuid and ${col('version')} = ${expected} returning *`,
    );
    if (!row) throw new AppError('VERSION_CONFLICT', 'Someone else changed this record');
    return row;
  }

  const repo: DynamicRepository = {
    config,
    alias,
    column: col,

    async findById(ctx, id, options = {}) {
      const [row] = await run(
        ctx,
        sql`select ${alias}.* from ${table} ${alias} where ${col('id')} = ${id}::uuid and ${sql.join(filters(ctx, options.includeDeleted), sql` and `)} limit 1`,
      );
      return row ?? null;
    },

    async getById(ctx, id, options = {}) {
      const row = await repo.findById(ctx, id, options);
      if (!row) throw notFound();
      return row;
    },

    async list(ctx, options = {}) {
      const where = sql.join(
        [...filters(ctx, options.includeDeleted), ...(options.where ? [options.where] : [])],
        sql` and `,
      );
      const order = options.orderBy?.length ? options.orderBy : [col('id')];
      const rows = await run(
        ctx,
        sql`select ${alias}.* from ${table} ${alias} where ${where} order by ${sql.join(order, sql`, `)} limit ${Math.min(options.limit ?? 50, 1000)} offset ${options.offset ?? 0}`,
      );
      if (options.noTotal) return { rows, total: rows.length };
      const cap = options.countLimit;
      const [count] = (await run(
        ctx,
        cap
          ? sql`select count(*)::int as n from (select 1 from ${table} ${alias} where ${where} limit ${cap}) c`
          : sql`select count(*)::int as n from ${table} ${alias} where ${where}`,
      )) as unknown as { n: number }[];
      const total = count?.n ?? 0;
      return cap && total >= cap ? { rows, total, totalCapped: true } : { rows, total };
    },

    async insert(ctx, values, options = {}) {
      assertWriteAllowed(config.entity, 'insert');
      checkColumns(values);
      if (config.companyScoped && !ctx.companyId) {
        throw new AppError('BAD_REQUEST', `Choose a company to create ${config.entity}`);
      }
      const cf = checkCf(values['cf'] ?? {});
      config.cfValidator?.(cf, 'insert');
      ctx.assertWritable?.({ ...values, ...(values['cf'] ? { cf } : {}) });
      const data: Record<string, unknown> = { ...values, cf };
      const names = Object.keys(data).filter((k) => k !== 'cf');
      const columns = [
        sql.identifier('id'),
        sql.identifier('tenant_id'),
        ...(config.companyScoped ? [sql.identifier('company_id')] : []),
        sql.identifier('created_by'),
        sql.identifier('updated_by'),
        sql.identifier('cf'),
        ...names.map((n) => sql.identifier(n)),
      ];
      const params = [
        sql`${options.id ?? newId()}::uuid`,
        sql`${ctx.tenantId}::uuid`,
        ...(config.companyScoped ? [sql`${ctx.companyId}::uuid`] : []),
        sql`${ctx.userId}::uuid`,
        sql`${ctx.userId}::uuid`,
        sql`${JSON.stringify(cf)}::jsonb`,
        ...names.map((n) => valueSql(n, data[n])),
      ];
      const [row] = await run(
        ctx,
        sql`insert into ${table} (${sql.join(columns, sql`, `)}) values (${sql.join(params, sql`, `)}) returning *`,
      );
      await audit(ctx, 'create', row!.id, null, snapshot(row!));
      return row!;
    },

    async update(ctx, id, expectedVersion, changes) {
      assertWriteAllowed(config.entity, 'update');
      checkColumns(changes);
      const current = await lockRow(ctx, id, false);
      checkVersion(current, expectedVersion);
      const set: Record<string, unknown> = { ...changes };
      if (changes['cf'] !== undefined) {
        const patch = checkCf(changes['cf']);
        const merged = checkCf(mergeCf((current['cf'] ?? {}) as Record<string, unknown>, patch));
        config.cfValidator?.(merged, 'update');
        set['cf'] = merged;
      }
      ctx.assertWritable?.(changes);
      const same = (a: unknown, b: unknown) =>
        JSON.stringify(jsonSafe(a)) === JSON.stringify(jsonSafe(b));
      if (Object.entries(set).every(([k, v]) => same(v, current[k]))) return current;
      const updated = await writeRow(ctx, id, expectedVersion, set);
      await audit(ctx, 'update', id, snapshot(current), snapshot(updated));
      return updated;
    },

    async softDelete(ctx, id, expectedVersion) {
      assertWriteAllowed(config.entity, 'delete');
      const current = await lockRow(ctx, id, false);
      checkVersion(current, expectedVersion);
      const [updated] = await run(
        ctx,
        sql`update ${table} ${alias} set "deleted_at" = now(), "updated_at" = now(), "updated_by" = ${ctx.userId}::uuid, "version" = ${alias}."version" + 1 where ${col('id')} = ${id}::uuid returning *`,
      );
      await audit(ctx, 'delete', id, snapshot(current), snapshot(updated!));
      return updated!;
    },

    async restore(ctx, id, expectedVersion) {
      assertWriteAllowed(config.entity, 'restore');
      const current = await lockRow(ctx, id, true);
      if (current['deleted_at'] === null)
        throw new AppError('INVALID_STATE', 'This record is not deleted');
      checkVersion(current, expectedVersion);
      const [updated] = await run(
        ctx,
        sql`update ${table} ${alias} set "deleted_at" = null, "updated_at" = now(), "updated_by" = ${ctx.userId}::uuid, "version" = ${alias}."version" + 1 where ${col('id')} = ${id}::uuid returning *`,
      );
      await audit(ctx, 'restore', id, snapshot(current), snapshot(updated!));
      return updated!;
    },
  };
  return repo;
}
