// DDL generator for metadata (docs/03 §5–5.1, P2-05/P2-06). Runs only while a config package
// is installed — in the install transaction, under an advisory lock, as the owner role:
//   - custom entities (`x_` tables, children included) get real tables with the standard
//     columns, RLS and typed columns for their fields; new fields add columns;
//   - nothing is ever dropped: a removed field or a changed type ARCHIVES the column (renamed
//     `zz_<key>_<yyyymmddhhmmss>`, data kept), then the new column is added;
//   - indexes: `unique`/`indexed` fields of custom tables (`cxu_`/`cxi_`), lookups (`cxi_`),
//     and `indexed`/`unique` custom fields (cf) on base tables as expression indexes
//     (`cfx_`/`cfu_`, the same expression the query compiler uses — `cf-sql.ts`);
//   - every statement is logged in `meta_ddl_log`.
// Identifiers are whitelisted (`^[a-z][a-z0-9_]{1,40}$`, custom tables `x_…`) and quoted; no
// value is ever interpolated. Planning is pure (`planSchemaSync`), so it is tested without SQL.
import { createHash } from 'node:crypto';

import { sql } from 'drizzle-orm';

import { cfExpressionText } from './cf-sql.js';
import { APP_ROLE } from './columns.js';
import { metaDdlLog } from './schema/metadata.js';
import type { Transaction } from './tenant.js';

/** The part of an EntityDefinition the schema needs (structural: core-metadata's type fits). */
export interface SchemaField {
  key: string;
  type: string;
  storage: 'column' | 'cf';
  unique?: boolean | undefined;
  indexed?: boolean | undefined;
  lookup?: { entity: string } | undefined;
}
export interface SchemaEntity {
  key: string;
  table: string;
  isCustom: boolean;
  scope: 'tenant' | 'company';
  fields: readonly SchemaField[];
}

export type DdlAction =
  | 'create_table'
  | 'add_column'
  | 'archive_column'
  | 'add_index'
  | 'drop_index'
  | 'add_foreign_key'
  | 'enable_rls';

export interface DdlStatement {
  target: string;
  action: DdlAction;
  sql: string;
}

export interface SchemaState {
  /** Every public table → its columns (name → `format_type`); columns only for x_ tables. */
  tables: Map<string, Map<string, string>>;
  /** Our indexes (cxi_/cxu_/cfx_/cfu_) → table. */
  indexes: Map<string, string>;
}

export class DdlError extends Error {
  constructor(
    readonly target: string,
    message: string,
  ) {
    super(message);
    this.name = 'DdlError';
  }
}

/** 03 §5.1 identifier whitelist. */
export const DDL_IDENTIFIER = /^[a-z][a-z0-9_]{1,40}$/;
export const CUSTOM_TABLE = /^x_[a-z0-9_]{1,38}$/;
const OUR_INDEX = /^(cxi|cxu|cfx|cfu|cxf)_/;
const DDL_LOCK_KEY = '5639413233818835272'; // "NEXUSMIG" + 1
const STANDARD = [
  'id',
  'tenant_id',
  'company_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'version',
  'deleted_at',
  'cf',
];

const q = (identifier: string) => {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(identifier)) {
    throw new DdlError(identifier, `Unsafe identifier "${identifier}"`);
  }
  return `"${identifier}"`;
};

/** Column type of a stored field; null = not stored (formula, rollup, child table). */
export function columnType(fieldType: string): string | null {
  switch (fieldType) {
    case 'int':
      return 'bigint';
    case 'decimal':
      return 'numeric(18,4)';
    case 'money':
      return 'numeric(18,2)';
    case 'percent':
      return 'numeric(9,4)';
    case 'date':
      return 'date';
    case 'datetime':
      return 'timestamp with time zone';
    case 'time':
      return 'time without time zone';
    case 'boolean':
      return 'boolean';
    case 'lookup':
    case 'file':
    case 'image':
    case 'signature':
      return 'uuid';
    case 'multiselect':
    case 'multilookup':
    case 'files':
    case 'json':
    case 'geo':
      return 'jsonb';
    case 'formula':
    case 'rollup':
    case 'table':
      return null;
    default:
      return 'text';
  }
}

/** ≤ 63 characters: long names keep a readable start plus a hash. */
export function indexName(prefix: string, table: string, column: string): string {
  const name = `${prefix}_${table}_${column}`;
  if (name.length <= 63) return name;
  const hash = createHash('sha1').update(name).digest('hex').slice(0, 10);
  return `${name.slice(0, 52)}_${hash}`;
}

const stamp = (d: Date) => d.toISOString().replace(/\D/g, '').slice(0, 14);

/** Pure: the statements that bring `state` to what `entities` need. */
export function planSchemaSync(
  entities: readonly SchemaEntity[],
  state: SchemaState,
  options: { now?: Date } = {},
): DdlStatement[] {
  const now = options.now ?? new Date();
  const out: DdlStatement[] = [];
  const fks: DdlStatement[] = [];
  const wantedIndexes = new Set<string>();
  const tableOf = new Map(entities.map((e) => [e.key, e.table]));
  const willExist = new Set([
    ...state.tables.keys(),
    ...entities.filter((e) => e.isCustom).map((e) => e.table),
  ]);

  for (const e of entities) {
    if (!e.isCustom) continue;
    if (!CUSTOM_TABLE.test(e.table) || !DDL_IDENTIFIER.test(e.table)) {
      throw new DdlError(e.key, `Custom table "${e.table}" must match x_[a-z0-9_] (≤ 41 chars)`);
    }
    const columns = new Map<string, { type: string; field: SchemaField }>();
    for (const f of e.fields) {
      const type = columnType(f.type);
      if (!type) continue;
      if (!DDL_IDENTIFIER.test(f.key)) {
        throw new DdlError(`${e.key}.${f.key}`, `Field key "${f.key}" can't be a column name`);
      }
      if (STANDARD.includes(f.key) || f.key.startsWith('zz_')) {
        throw new DdlError(`${e.key}.${f.key}`, `"${f.key}" is a reserved column name`);
      }
      columns.set(f.key, { type, field: f });
    }
    const existing = state.tables.get(e.table);
    const company = e.scope === 'company';
    const fresh = new Set<string>();
    if (!existing) {
      const defs = [
        '"id" uuid PRIMARY KEY NOT NULL',
        '"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE restrict',
        ...(company
          ? ['"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE restrict']
          : []),
        '"created_at" timestamp with time zone DEFAULT now() NOT NULL',
        '"created_by" uuid',
        '"updated_at" timestamp with time zone DEFAULT now() NOT NULL',
        '"updated_by" uuid',
        '"version" integer DEFAULT 1 NOT NULL',
        '"deleted_at" timestamp with time zone',
        `"cf" jsonb DEFAULT '{}'::jsonb NOT NULL`,
        ...[...columns].map(([key, c]) => `${q(key)} ${c.type}`),
      ];
      out.push({
        target: e.key,
        action: 'create_table',
        sql: `CREATE TABLE ${q(e.table)} (\n  ${defs.join(',\n  ')}\n)`,
      });
      const tenantMatch = `"tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid`;
      out.push({
        target: e.key,
        action: 'enable_rls',
        sql: `ALTER TABLE ${q(e.table)} ENABLE ROW LEVEL SECURITY`,
      });
      out.push({
        target: e.key,
        action: 'enable_rls',
        sql: `CREATE POLICY "tenant_isolation" ON ${q(e.table)} AS PERMISSIVE FOR ALL TO ${q(APP_ROLE)} USING (${tenantMatch}) WITH CHECK (${tenantMatch})`,
      });
      for (const key of columns.keys()) fresh.add(key);
    } else {
      for (const [column, type] of existing) {
        if (STANDARD.includes(column) || column.startsWith('zz_')) continue;
        const wanted = columns.get(column);
        if (!wanted || wanted.type !== type) {
          const archived = `zz_${column}_${stamp(now)}`;
          out.push({
            target: `${e.key}.${column}`,
            action: 'archive_column',
            sql: `ALTER TABLE ${q(e.table)} RENAME COLUMN ${q(column)} TO ${q(archived)}`,
          });
        }
      }
      for (const [key, c] of columns) {
        if (existing.get(key) === c.type) continue;
        out.push({
          target: `${e.key}.${key}`,
          action: 'add_column',
          sql: `ALTER TABLE ${q(e.table)} ADD COLUMN ${q(key)} ${c.type}`,
        });
        fresh.add(key);
      }
    }
    const scopeCols = company ? '"tenant_id", "company_id"' : '"tenant_id"';
    const base = indexName('cxi', e.table, company ? 'company' : 'tenant');
    wantedIndexes.add(base);
    if (!state.indexes.has(base)) {
      out.push({
        target: e.key,
        action: 'add_index',
        sql: `CREATE INDEX ${q(base)} ON ${q(e.table)} (${company ? '"company_id"' : '"tenant_id"'})`,
      });
    }
    for (const [key, { field }] of columns) {
      if (field.unique) {
        const name = indexName('cxu', e.table, key);
        wantedIndexes.add(name);
        if (!state.indexes.has(name) || fresh.has(key)) {
          out.push({
            target: `${e.key}.${key}`,
            action: 'add_index',
            sql: `CREATE UNIQUE INDEX ${q(name)} ON ${q(e.table)} (${scopeCols}, ${q(key)}) WHERE "deleted_at" IS NULL`,
          });
        }
      } else if (field.indexed || field.type === 'lookup') {
        const name = indexName('cxi', e.table, key);
        wantedIndexes.add(name);
        if (!state.indexes.has(name) || fresh.has(key)) {
          out.push({
            target: `${e.key}.${key}`,
            action: 'add_index',
            sql: `CREATE INDEX ${q(name)} ON ${q(e.table)} (${q(key)})`,
          });
        }
      }
      // Referential integrity for lookups whose target table exists (soft deletes keep rows).
      const target = field.lookup ? tableOf.get(field.lookup.entity) : undefined;
      if (fresh.has(key) && target && willExist.has(target)) {
        fks.push({
          target: `${e.key}.${key}`,
          action: 'add_foreign_key',
          sql: `ALTER TABLE ${q(e.table)} ADD CONSTRAINT ${q(indexName('cxf', e.table, key))} FOREIGN KEY (${q(key)}) REFERENCES ${q(target)}("id") ON DELETE restrict`,
        });
      }
    }
  }

  // Custom fields on base tables: expression indexes (P2-05).
  for (const e of entities) {
    if (e.isCustom || !state.tables.has(e.table)) continue;
    const company = e.scope === 'company';
    for (const f of e.fields) {
      if (f.storage !== 'cf' || !(f.indexed || f.unique)) continue;
      const expr = cfExpressionText(f.key, f.type);
      const name = indexName(f.unique ? 'cfu' : 'cfx', e.table, f.key);
      wantedIndexes.add(name);
      if (state.indexes.has(name)) continue;
      out.push({
        target: `${e.key}.cf.${f.key}`,
        action: 'add_index',
        sql: f.unique
          ? `CREATE UNIQUE INDEX ${q(name)} ON ${q(e.table)} (${company ? '"company_id", ' : '"tenant_id", '}(${expr})) WHERE "deleted_at" IS NULL AND "cf" ? '${f.key}'`
          : `CREATE INDEX ${q(name)} ON ${q(e.table)} ((${expr}))`,
      });
    }
  }

  // Indexes we made that nothing needs any more (no data in an index: safe to drop).
  for (const [name, table] of state.indexes) {
    if (!wantedIndexes.has(name) && !name.startsWith('cxf_')) {
      out.push({ target: table, action: 'drop_index', sql: `DROP INDEX IF EXISTS ${q(name)}` });
    }
  }
  return [...out, ...fks];
}

/** Reads the live schema the planner needs. */
export async function readSchemaState(tx: Transaction): Promise<SchemaState> {
  const tables = new Map<string, Map<string, string>>();
  const t = await tx.execute<{ name: string }>(
    sql`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')`,
  );
  for (const row of t.rows) tables.set(row.name, new Map());
  const cols = await tx.execute<{ tbl: string; col: string; type: string }>(
    sql`select c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as type
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid
        where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'x\\_%'
          and a.attnum > 0 and not a.attisdropped`,
  );
  for (const row of cols.rows) tables.get(row.tbl)?.set(row.col, row.type);
  const indexes = new Map<string, string>();
  const idx = await tx.execute<{ name: string; tbl: string }>(
    sql`select indexname as name, tablename as tbl from pg_indexes
        where schemaname = 'public' and indexname ~ '^(cxi|cxu|cfx|cfu)_'`,
  );
  for (const row of idx.rows) if (OUR_INDEX.test(row.name)) indexes.set(row.name, row.tbl);
  return { tables, indexes };
}

/**
 * Brings the database in line with `entities` inside `tx` (the package install transaction):
 * advisory lock → read → plan → execute + log. Returns what ran.
 */
export async function syncMetadataSchema(
  tx: Transaction,
  entities: readonly SchemaEntity[],
  options: { packageVersion: number | null; now?: Date },
): Promise<DdlStatement[]> {
  await tx.execute(sql`select pg_advisory_xact_lock(${DDL_LOCK_KEY}::bigint)`);
  const plan = planSchemaSync(entities, await readSchemaState(tx), options);
  for (const statement of plan) {
    const started = Date.now();
    try {
      await tx.execute(sql.raw(statement.sql));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new DdlError(statement.target, `${statement.action} failed: ${message}`);
    }
    await tx.insert(metaDdlLog).values({
      packageVersion: options.packageVersion,
      target: statement.target,
      action: statement.action,
      statement: statement.sql,
      durationMs: Date.now() - started,
    });
  }
  return plan;
}
