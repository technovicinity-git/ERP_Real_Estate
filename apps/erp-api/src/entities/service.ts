// Generic entity service (docs/07 §4.3, 03 §3–5, P2-07): CRUD for every metadata entity —
// base entities (module tables) and custom ones (`x_` tables) — with:
//   - permissions per action (`<permissionsKey>.read/create/update/delete`, `write` = both),
//     the RBAC row scope and field access (hidden/mask on read, FIELD_FORBIDDEN on write);
//   - licensing: entities of deselected features 402; read-only data refuses writes (402);
//   - server-side validation of every field (types, options, lookups exist, required/readOnly
//     conditions, custom validation expressions), defaults, formulas, rollups;
//   - child tables (replace semantics), number series, module hooks, audit (repository) and
//     a `core.record.changed` event in the same transaction.
import { AppError, type Filter, todayIn } from '@nexus/contracts';
import { applyFieldAccess, type EffectivePermissions, fieldAccess } from '@nexus/core-auth';
import { publish } from '@nexus/core-events';
import {
  evaluate,
  evaluateCondition,
  type Expr,
  exprContext,
  type ExprValue,
  type FieldDefinition,
  toJsonValue,
} from '@nexus/core-metadata';
import type { NumberingService } from '@nexus/core-numbering';
import {
  auditLog,
  compileFilter,
  type Database,
  type DynamicRow,
  FilterFieldError,
  type RepoContext,
} from '@nexus/db';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import type { Request } from 'express';

import type { RecordAccessRule } from '../files/record-access.js';
import type { MetadataStore } from '../metadata/store.js';
import { inTransaction } from '../repo-context.js';
import { recordChanged } from './events.js';
import type { EntityHookRegistry, HookContext } from './hooks.js';
import { type EntityModel, EntityModels, flatValues, systemRepo, toStorage } from './model.js';

export { flatValues, systemRepo, toStorage };
import { FieldProblems, isEmpty, normalizeValue, outputValue } from './values.js';

export type EntityRecord = Record<string, unknown> & { id: string; version: number };

export interface ListQuery {
  page: number;
  pageSize: number;
  filter?: Filter;
  sort?: { field: string; dir: 'asc' | 'desc' }[];
  q?: string;
  includeDeleted?: boolean;
}

export interface ListResult {
  data: EntityRecord[];
  meta: { page: number; pageSize: number; total: number; totalCapped?: boolean };
  /** Display titles of looked-up records: `{ project_id: { <id>: 'Green View' } }`. */
  titles: Record<string, Record<string, string>>;
}

export interface EntityServiceDeps {
  db: Database;
  metadata: MetadataStore;
  hooks: EntityHookRegistry;
  numbering?: NumberingService;
  /** Effective setting values for expressions (`settings.*`). */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

type Action = 'read' | 'create' | 'update' | 'delete';

/**
 * Rows a list counts past the requested page (P9-09): enough for any filter a person pages
 * through, bounded on tables of millions (vouchers, ledger) where an exact count scans them all.
 */
export const LIST_COUNT_WINDOW = 10_000;

const STD_OUT = [
  'id',
  'version',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'deleted_at',
  'company_id',
];

/** The request's child table rows by table field key, for hooks (absent = unchanged). */
const childRows = (children: Map<FieldDefinition, Record<string, unknown>[]>) =>
  Object.fromEntries([...children].map(([f, rows]) => [f.key, rows]));

export class EntityService {
  private modelsCache: EntityModels | null = null;

  constructor(readonly deps: EntityServiceDeps) {}

  get db(): Database {
    return this.deps.db;
  }

  /** Entity models of the tenant's current effective metadata. */
  async models(tenantId: string): Promise<EntityModels> {
    const loaded = await this.deps.metadata.get(tenantId);
    if (this.modelsCache?.hash !== loaded.hash) {
      this.modelsCache = new EntityModels(loaded.metadata, loaded.hash, this.deps.metadata.modules);
    }
    return this.modelsCache;
  }

  private async model(req: Request, key: string) {
    const tenantId = req.ctx.tenantId;
    if (!tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const models = await this.models(tenantId);
    return { models, model: models.get(key) };
  }

  /** The first permission key of the action the user holds, or 403. */
  private async authorize(req: Request, model: EntityModel, action: Action): Promise<string> {
    for (const key of model.permissionKeys(action)) {
      if (await req.ctx.can(key)) return key;
    }
    throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
  }

  private assertWritableEntity(models: EntityModels, model: EntityModel) {
    if (models.isReadonly(model.key)) {
      throw new AppError(
        'LICENSE_READONLY',
        'This data is read-only: its feature is no longer licensed',
      );
    }
  }

  /**
   * Attachments on metadata records (P1-08 registry fallback): the entity's read/update keys and
   * row scope. Undefined until the tenant's metadata is loaded, or for an unknown entity.
   */
  recordAccessRule(
    entityKey: string,
    permissionExists: (key: string) => boolean,
  ): RecordAccessRule | undefined {
    const model = this.modelsCache?.find(entityKey);
    if (!model) return undefined;
    const [update, write] = model.permissionKeys('update');
    return {
      entity: entityKey,
      readPermission: model.permissionKeys('read')[0]!,
      writePermission: permissionExists(update!) ? update! : write!,
      async find(tx, recordId, predicate) {
        if (!/^[0-9a-f-]{36}$/i.test(recordId)) return null;
        const settings = await tx.execute<{ t: string; c: string | null }>(
          sql`select current_setting('app.tenant_id', true) as t, nullif(current_setting('app.company_id', true), '') as c`,
        );
        const { t, c } = settings.rows[0]!;
        const row = await model.repo.findById(
          {
            tx,
            tenantId: t,
            companyId: c,
            companyIds: c ? [c] : [],
            userId: null,
            scope: predicate,
          },
          recordId,
        );
        return row ? { companyId: (row['company_id'] as string | undefined) ?? null } : null;
      },
    };
  }

  // ---------------------------------------------------------------- reading

  async list(req: Request, entityKey: string, query: ListQuery): Promise<ListResult> {
    const { model } = await this.model(req, entityKey);
    const permission = await this.authorize(req, model, 'read');
    const access = await req.ctx.access();
    const visible = (f: FieldDefinition | undefined) =>
      !f || fieldLevel(access, model, f) !== 'hidden';
    const where: SQL[] = [];
    const today = todayIn();
    try {
      if (query.filter) {
        where.push(
          compileFilter(
            query.filter,
            (path) => {
              const r = model.resolve(path);
              if (!visible(r.field)) throw new FilterFieldError(path, `Unknown field "${path}"`);
              return r;
            },
            { today },
          ),
        );
      }
      if (query.q) {
        const text = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const parts = model.def.searchFields
          .map((k) => model.field(k))
          .filter(
            (f): f is FieldDefinition =>
              Boolean(f) && model.storage(f!) !== 'computed' && visible(f),
          )
          .map((f) => sql`${model.resolve(f.key).expr}::text ilike ${text}`);
        if (parts.length) where.push(sql`(${sql.join(parts, sql` or `)})`);
      }
    } catch (error) {
      if (error instanceof FilterFieldError) {
        throw new AppError('VALIDATION_FAILED', error.message, {
          details: [
            { path: `query.filter.${error.path}`, code: 'unknown_field', message: error.message },
          ],
        });
      }
      throw error;
    }
    const orderBy: SQL[] = [];
    for (const s of query.sort ?? []) {
      let r;
      try {
        r = model.resolve(s.field);
      } catch (error) {
        if (error instanceof FilterFieldError) {
          throw new AppError('VALIDATION_FAILED', error.message, {
            details: [{ path: 'query.sort', code: 'unknown_field', message: error.message }],
          });
        }
        throw error;
      }
      if (!visible(r.field)) throw new AppError('VALIDATION_FAILED', `Unknown field "${s.field}"`);
      // A column that is never empty sorts in plain index order (`desc` = nulls first), so a
      // btree on it serves the page; `desc nulls last` would sort the whole table (P9-09).
      const neverEmpty =
        !s.field.includes('.') &&
        (r.field
          ? r.field.required === true && model.storage(r.field) === 'column'
          : s.field !== 'created_by' && s.field !== 'updated_by');
      orderBy.push(
        sql`${r.expr} ${sql.raw(s.dir === 'desc' ? (neverEmpty ? 'desc' : 'desc nulls last') : 'asc nulls last')}`,
      );
    }
    orderBy.push(sql`${model.repo.column('id')} asc`);

    return inTransaction(
      req,
      this.db,
      { permission, entity: model.def.permissionsKey },
      async (repo) => {
        const { rows, total, totalCapped } = await model.repo.list(repo, {
          ...(where.length ? { where: sql.join(where, sql` and `) } : {}),
          orderBy,
          limit: query.pageSize,
          offset: (query.page - 1) * query.pageSize,
          countLimit: query.page * query.pageSize + LIST_COUNT_WINDOW,
          includeDeleted: query.includeDeleted ?? false,
        });
        const rollups = await this.rollups(repo, model, rows);
        const records = rows.map((row) => this.shape(model, row, access, rollups.get(row.id)));
        return {
          data: records,
          meta: {
            page: query.page,
            pageSize: query.pageSize,
            total,
            ...(totalCapped ? { totalCapped } : {}),
          },
          titles: await this.titles(repo, model, records),
        };
      },
    );
  }

  async get(
    req: Request,
    entityKey: string,
    id: string,
    options: { includeChildren?: boolean; includeDeleted?: boolean } = {},
  ): Promise<{ data: EntityRecord; titles: ListResult['titles'] }> {
    const { models, model } = await this.model(req, entityKey);
    const permission = await this.authorize(req, model, 'read');
    const access = await req.ctx.access();
    return inTransaction(
      req,
      this.db,
      { permission, entity: model.def.permissionsKey },
      async (repo) => {
        const row = await model.repo.getById(repo, id, {
          includeDeleted: options.includeDeleted ?? false,
        });
        const rollups = await this.rollups(repo, model, [row]);
        const record = this.shape(model, row, access, rollups.get(row.id));
        const childTitles: ListResult['titles'] = {};
        if (options.includeChildren !== false) {
          for (const f of model.def.fields.filter((x) => x.type === 'table' && x.table)) {
            if (fieldLevel(access, model, f) === 'hidden') continue;
            const child = models.get(f.table!.entity);
            const { rows } = await child.repo.list(systemRepo(repo), {
              where: sql`${child.repo.column(f.table!.parentField)} = ${row.id}::uuid`,
              orderBy: [sql`${child.repo.column('created_at')}`, sql`${child.repo.column('id')}`],
              limit: 1000,
              noTotal: true,
            });
            const shaped = rows.map((r) => this.shape(child, r, access, undefined));
            record[f.key] = shaped;
            // Titles of the child rows' lookups, as `<table field>.<lookup field>`.
            for (const [k, v] of Object.entries(await this.titles(repo, child, shaped))) {
              childTitles[`${f.key}.${k}`] = v;
            }
          }
        }
        return {
          data: record,
          titles: { ...(await this.titles(repo, model, [record])), ...childTitles },
        };
      },
    );
  }

  /** `[{id, title, subtitle}]` for lookup pickers: search fields, read permission + scope. */
  async lookup(req: Request, entityKey: string, q: string | undefined, limit = 20) {
    const { model } = await this.model(req, entityKey);
    const permission = await this.authorize(req, model, 'read');
    const titleField = model.field(model.def.titleField);
    return inTransaction(req, this.db, { permission }, async (repo) => {
      const where: SQL[] = [];
      if (q) {
        const text = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const parts = [model.def.titleField, ...model.def.searchFields]
          .map((k) => model.field(k))
          .filter((f): f is FieldDefinition => Boolean(f) && model.storage(f!) !== 'computed')
          .map((f) => sql`${model.resolve(f.key).expr}::text ilike ${text}`);
        if (parts.length) where.push(sql`(${sql.join(parts, sql` or `)})`);
      }
      const { rows } = await model.repo.list(repo, {
        ...(where.length ? { where: sql.join(where, sql` and `) } : {}),
        orderBy:
          titleField && model.storage(titleField) !== 'computed'
            ? [sql`${model.resolve(titleField.key).expr} asc nulls last`]
            : [],
        limit: Math.min(limit, 50),
        noTotal: true,
      });
      const subtitleKey = model.def.searchFields.find((k) => k !== model.def.titleField);
      return rows.map((row) => {
        const flat = flatValues(model, row);
        return {
          id: row.id,
          title: asText(flat[model.def.titleField] ?? row.id),
          subtitle: subtitleKey && flat[subtitleKey] != null ? asText(flat[subtitleKey]) : null,
        };
      });
    });
  }

  /** Audit trail of a record (create/update/delete/restore with diffs). */
  async history(req: Request, entityKey: string, id: string) {
    const { model } = await this.model(req, entityKey);
    const permission = await this.authorize(req, model, 'read');
    return inTransaction(req, this.db, { permission }, async (repo) => {
      await model.repo.getById(repo, id, { includeDeleted: true }); // in scope, or 404
      const rows = await repo.tx
        .select({
          id: auditLog.id,
          at: auditLog.at,
          userId: auditLog.userId,
          action: auditLog.action,
          diff: auditLog.diff,
        })
        .from(auditLog)
        .where(and(eq(auditLog.entity, model.def.permissionsKey), eq(auditLog.recordId, id)))
        .orderBy(desc(auditLog.at))
        .limit(200);
      return rows.map((r) => ({ ...r, id: String(r.id), at: r.at.toISOString() }));
    });
  }

  // ---------------------------------------------------------------- writing

  async create(
    req: Request,
    entityKey: string,
    body: Record<string, unknown>,
  ): Promise<EntityRecord> {
    const { models, model } = await this.model(req, entityKey);
    this.assertWritableEntity(models, model);
    const permission = await this.authorize(req, model, 'create');
    const id = await inTransaction(
      req,
      this.db,
      { permission, entity: model.def.permissionsKey },
      async (repo) => {
        const { values, children, changed } = await this.prepare(
          req,
          repo,
          models,
          model,
          body,
          null,
        );
        if (model.def.numberSeries && this.deps.numbering) {
          const target = model.field('doc_no') ?? model.field(model.def.titleField);
          if (target && isEmpty(values[target.key]) && repo.companyId) {
            const issued = await this.deps.numbering.next(repo.tx, {
              companyId: repo.companyId,
              docType: model.def.numberSeries,
            });
            values[target.key] = issued.number;
          }
        }
        const hookCtx: HookContext = {
          repo,
          entity: model.def,
          record: values,
          previous: null,
          changed,
          children: childRows(children),
        };
        await this.deps.hooks.run('beforeCreate', hookCtx);
        const row = await model.repo.insert(repo, toStorage(model, values));
        await this.writeChildren(repo, models, model, row.id, children, true);
        hookCtx.record = { ...values, id: row.id };
        await this.deps.hooks.run('afterCreate', hookCtx);
        await this.event(repo, model, row.id, 'create', changed);
        return row.id;
      },
    );
    return (await this.get(req, entityKey, id)).data;
  }

  async update(
    req: Request,
    entityKey: string,
    id: string,
    version: number,
    body: Record<string, unknown>,
  ): Promise<EntityRecord> {
    const { models, model } = await this.model(req, entityKey);
    this.assertWritableEntity(models, model);
    const permission = await this.authorize(req, model, 'update');
    await inTransaction(
      req,
      this.db,
      { permission, entity: model.def.permissionsKey },
      async (repo) => {
        const current = await model.repo.getById(repo, id);
        if (current.version !== version) {
          throw new AppError(
            'VERSION_CONFLICT',
            'Someone else changed this record. Reload it and try again.',
            {
              details: [
                { path: 'version', code: 'stale', message: `currentVersion=${current.version}` },
              ],
            },
          );
        }
        const previous = flatValues(model, current);
        const { values, children, changed } = await this.prepare(
          req,
          repo,
          models,
          model,
          body,
          previous,
        );
        const hookCtx: HookContext = {
          repo,
          entity: model.def,
          record: { ...values, id },
          previous,
          changed,
          children: childRows(children),
        };
        await this.deps.hooks.run('beforeUpdate', hookCtx);
        const patch = Object.fromEntries(
          changed.filter((k) => k in values).map((k) => [k, values[k]]),
        );
        // Stored formulas follow their inputs.
        for (const f of model.def.fields) {
          if (
            f.type === 'formula' &&
            model.storage(f) !== 'computed' &&
            values[f.key] !== previous[f.key]
          ) {
            patch[f.key] = values[f.key];
          }
        }
        await model.repo.update(repo, id, version, toStorage(model, patch, true));
        await this.writeChildren(repo, models, model, id, children, false);
        await this.deps.hooks.run('afterUpdate', hookCtx);
        if (changed.length) await this.event(repo, model, id, 'update', changed);
      },
    );
    return (await this.get(req, entityKey, id)).data;
  }

  async remove(req: Request, entityKey: string, id: string, version: number): Promise<void> {
    const { models, model } = await this.model(req, entityKey);
    this.assertWritableEntity(models, model);
    const permission = await this.authorize(req, model, 'delete');
    await inTransaction(req, this.db, { permission }, async (repo) => {
      const current = await model.repo.getById(repo, id);
      const previous = flatValues(model, current);
      const hookCtx: HookContext = {
        repo,
        entity: model.def,
        record: previous,
        previous,
        changed: [],
      };
      await this.deps.hooks.run('beforeDelete', hookCtx);
      this.assertDeletableState(models, model, previous);
      await model.repo.softDelete(repo, id, version);
      await this.deps.hooks.run('afterDelete', hookCtx);
      await this.event(repo, model, id, 'delete', []);
    });
  }

  async restore(
    req: Request,
    entityKey: string,
    id: string,
    version: number,
  ): Promise<EntityRecord> {
    const { models, model } = await this.model(req, entityKey);
    this.assertWritableEntity(models, model);
    const permission = await this.authorize(req, model, 'delete');
    await inTransaction(req, this.db, { permission }, async (repo) => {
      await model.repo.restore(repo, id, version);
      await this.event(repo, model, id, 'restore', []);
    });
    return (await this.get(req, entityKey, id)).data;
  }

  /** A workflow record can be deleted only while its state is editable (07 §4.3). */
  private assertDeletableState(
    models: EntityModels,
    model: EntityModel,
    record: Record<string, unknown>,
  ) {
    const wfKey = model.def.workflow;
    if (!wfKey) return;
    const wf = models.metadata.workflows.find((w) => w.key === wfKey);
    if (!wf) return;
    const state = wf.states.find((s) => s.key === (record[wf.stateField] ?? wf.initial));
    if (state && !state.editable) {
      throw new AppError('INVALID_STATE', `A record in state "${state.key}" can't be deleted`);
    }
  }

  // ---------------------------------------------------------------- validation

  /**
   * Checks and normalizes `body` against the entity (create when `previous` is null):
   * known fields only, types, read-only, defaults, formulas, required/readOnly conditions,
   * custom validation, lookups that exist. Returns the full record values.
   */
  private async prepare(
    req: Request,
    repo: RepoContext,
    models: EntityModels,
    model: EntityModel,
    body: Record<string, unknown>,
    previous: Record<string, unknown> | null,
  ) {
    const problems = new FieldProblems();
    const values: Record<string, unknown> = { ...(previous ?? {}) };
    const changed: string[] = [];
    const children = new Map<FieldDefinition, unknown[]>();
    const creating = previous === null;
    const context = await this.exprBase(req);

    for (const [key, raw] of Object.entries(body)) {
      if (key === 'version') continue;
      const f = model.field(key);
      if (!f) {
        problems.add(
          key,
          STD_OUT.includes(key) ? 'read_only' : 'unknown_field',
          STD_OUT.includes(key) ? `${key} is set by the system` : `Unknown field "${key}"`,
        );
        continue;
      }
      if (f.type === 'table') {
        if (!Array.isArray(raw)) problems.add(key, 'invalid_type', 'Must be a list of rows');
        else children.set(f, raw);
        continue;
      }
      if (f.type === 'formula' || f.type === 'rollup') {
        // Clients may echo computed values back; they are ignored (recomputed here).
        continue;
      }
      const value = normalizeValue(f, raw, key, problems);
      if (value === undefined) continue;
      const before = creating ? undefined : values[key];
      if (!creating && JSON.stringify(before ?? null) === JSON.stringify(value)) continue;
      if (
        f.readOnly === true &&
        !(creating && JSON.stringify(value) === JSON.stringify(staticDefault(f)))
      ) {
        problems.add(key, 'read_only', 'This field can’t be changed');
        continue;
      }
      values[key] = value;
      changed.push(key);
    }

    // Defaults for what a new record didn't get.
    if (creating) {
      for (const f of model.def.fields) {
        if (f.default === undefined || values[f.key] !== undefined || f.type === 'table') continue;
        const value = isExprObject(f.default)
          ? safeEval(f.default as Expr, ctxFor({ ...context, record: values }))
          : f.default;
        if (value !== undefined && value !== null) {
          values[f.key] = normalizeValue(f, toJsonValue(value as never), f.key, problems) ?? null;
          changed.push(f.key);
        }
      }
    }

    // Formulas (in field order: later formulas may use earlier ones).
    for (const f of model.def.fields) {
      if (f.type !== 'formula' || !f.formula) continue;
      values[f.key] = formulaValue(f, values, context);
    }

    // Conditional rules, custom validation.
    const ctx = ctxFor({ ...context, record: values });
    for (const f of model.def.fields) {
      if (f.type === 'formula' || f.type === 'rollup') continue;
      const hidden = f.hidden === true || (isExprObject(f.hidden) && safeCondition(f.hidden, ctx));
      const required =
        f.required === true || (isExprObject(f.required) && safeCondition(f.required, ctx));
      if (f.type === 'table') {
        if (required && !hidden && (children.get(f)?.length ?? 0) === 0 && creating) {
          problems.add(f.key, 'required', 'Add at least one row');
        }
        continue;
      }
      if (required && !hidden && isEmpty(values[f.key]) && !problems.has(f.key)) {
        problems.add(f.key, 'required', 'Required');
      }
      if (
        !creating &&
        isExprObject(f.readOnly) &&
        changed.includes(f.key) &&
        safeCondition(f.readOnly, ctxFor({ ...context, record: previous }))
      ) {
        problems.add(f.key, 'read_only', 'This field can’t be changed now');
      }
      if (
        f.validation?.custom &&
        !isEmpty(values[f.key]) &&
        !safeCondition(f.validation.custom, ctx)
      ) {
        problems.add(f.key, 'custom', f.validation.message?.en ?? 'Invalid value');
      }
    }

    // Lookups must point at records that exist (tenant/company), not deleted.
    for (const f of model.def.fields) {
      if (f.type !== 'lookup' || !f.lookup || !changed.includes(f.key) || isEmpty(values[f.key]))
        continue;
      const target = models.find(f.lookup.entity);
      if (!target) continue;
      const found = await target.repo.findById(systemRepo(repo), values[f.key] as string);
      if (!found) problems.add(f.key, 'not_found', 'The selected record doesn’t exist');
    }

    // Child rows: validated against the child entity.
    const preparedChildren = new Map<FieldDefinition, Record<string, unknown>[]>();
    for (const [f, rows] of children) {
      const child = models.get(f.table!.entity);
      const out: Record<string, unknown>[] = [];
      rows.forEach((raw, i) => {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
          problems.add(`${f.key}[${i}]`, 'invalid_type', 'Must be an object');
          return;
        }
        const row: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (k === 'id' || k === 'version') {
            row[k] = v;
            continue;
          }
          if (k === f.table!.parentField) continue;
          const cf = child.field(k);
          if (!cf || cf.type === 'formula' || cf.type === 'rollup' || cf.type === 'table') {
            if (!cf) problems.add(`${f.key}[${i}].${k}`, 'unknown_field', `Unknown field "${k}"`);
            continue;
          }
          const value = normalizeValue(cf, v, `${f.key}[${i}].${k}`, problems);
          if (value !== undefined) row[k] = value;
        }
        for (const cf of child.def.fields) {
          if (cf.key === f.table!.parentField || cf.type === 'table' || cf.type === 'rollup')
            continue;
          if (cf.type === 'formula' && cf.formula) row[cf.key] = formulaValue(cf, row, context);
          const path = `${f.key}[${i}].${cf.key}`;
          if (
            cf.required === true &&
            isEmpty(row[cf.key]) &&
            cf.type !== 'formula' &&
            !problems.has(path)
          ) {
            problems.add(path, 'required', 'Required');
          }
        }
        out.push(row);
      });
      preparedChildren.set(f, out);
      changed.push(f.key);
    }

    if (problems.any) {
      throw new AppError('VALIDATION_FAILED', problems.details[0]!.message, {
        details: problems.details,
      });
    }
    return { values, children: preparedChildren, changed };
  }

  /** Replace semantics: rows with `id` update, rows without insert, missing rows are deleted. */
  private async writeChildren(
    repo: RepoContext,
    models: EntityModels,
    model: EntityModel,
    parentId: string,
    children: Map<FieldDefinition, Record<string, unknown>[]>,
    creating: boolean,
  ) {
    const sys = systemRepo(repo);
    for (const [f, rows] of children) {
      const child = models.get(f.table!.entity);
      const parentField = f.table!.parentField;
      const existing = creating
        ? []
        : (
            await child.repo.list(sys, {
              where: sql`${child.repo.column(parentField)} = ${parentId}::uuid`,
              limit: 1000,
              noTotal: true,
            })
          ).rows;
      const byId = new Map(existing.map((r) => [r.id, r]));
      // Dropped rows go first, so a re-sent row (no id) can take a unique value they held
      // (e.g. one landowner allocation per unit).
      const kept = new Set(
        rows
          .map((r) => (r as { id?: string }).id)
          .filter((id): id is string => !!id && byId.has(id)),
      );
      for (const r of existing) {
        if (!kept.has(r.id)) await child.repo.softDelete(sys, r.id, r.version);
      }
      for (const row of rows) {
        const { id, version, ...fields } = row as { id?: string; version?: number } & Record<
          string,
          unknown
        >;
        if (id && byId.has(id)) {
          const current = byId.get(id)!;
          await child.repo.update(
            sys,
            id,
            version ?? current.version,
            toStorage(child, fields, true),
          );
        } else {
          await child.repo.insert(sys, toStorage(child, { ...fields, [parentField]: parentId }));
        }
      }
      void model;
    }
  }

  private async event(
    repo: RepoContext,
    model: EntityModel,
    id: string,
    action: 'create' | 'update' | 'delete' | 'restore',
    changed: string[],
  ) {
    await publish(
      repo,
      recordChanged,
      {
        entity: model.key,
        id,
        action,
        changed,
        depth: 0,
        userId: repo.userId,
        companyId: repo.companyId,
      },
      { aggregate: model.key, aggregateId: id },
    );
  }

  // ---------------------------------------------------------------- shaping

  /** Expression variables of a request (user, company, settings, today). */
  async exprBase(req: Request) {
    const ctx = req.ctx;
    const tenantId = ctx.tenantId!;
    return {
      user: ctx.user ? { id: ctx.user.id, username: ctx.user.username } : {},
      company: { id: ctx.companyId },
      settings:
        (await this.deps.settings?.(tenantId)) ??
        (await this.deps.metadata.get(tenantId)).metadata.settingValues,
      today: todayIn(),
    };
  }

  /** API shape of a row: flat field values, computed formulas, rollups, field access applied. */
  private shape(
    model: EntityModel,
    row: DynamicRow,
    access: EffectivePermissions | null,
    rollups: Record<string, unknown> | undefined,
  ): EntityRecord {
    const flat = flatValues(model, row);
    for (const f of model.def.fields) {
      if (f.type === 'formula' && model.storage(f) === 'computed')
        flat[f.key] = formulaValue(f, flat, { today: todayIn() });
      if (f.type === 'rollup') flat[f.key] = rollups?.[f.key] ?? null;
    }
    // Field access through the ONE stripping function (09 §2.4): columns + cf object.
    const structured: Record<string, unknown> = {};
    const cf: Record<string, unknown> = {};
    for (const f of model.def.fields) {
      if (f.type === 'table') continue;
      if (f.storage === 'cf') cf[f.key] = flat[f.key] ?? null;
      else structured[f.key] = flat[f.key] ?? null;
    }
    structured['cf'] = cf;
    const eff = access
      ? fieldAccess(access, model.def.permissionsKey)
      : { defaultLevel: 'edit' as const, fields: {} };
    const [visible] = applyFieldAccess([structured], eff);
    const { cf: visibleCf, ...rest } = visible as Record<string, unknown> & {
      cf?: Record<string, unknown>;
    };
    const out: Record<string, unknown> = {};
    for (const k of STD_OUT) if (k in row) out[k] = outputSystem(k, row[k]);
    return { ...out, ...rest, ...(visibleCf ?? {}) } as EntityRecord;
  }

  /** Titles of looked-up records, batched per lookup field (tenant/company scoped). */
  private async titles(repo: RepoContext, model: EntityModel, records: Record<string, unknown>[]) {
    const out: ListResult['titles'] = {};
    const models = this.modelsCache!;
    for (const f of model.def.fields) {
      if (f.type !== 'lookup' || !f.lookup) continue;
      const ids = [
        ...new Set(records.map((r) => r[f.key]).filter((v): v is string => typeof v === 'string')),
      ];
      if (!ids.length) continue;
      const target = models.find(f.lookup.entity);
      if (!target) continue;
      const titleKey = f.lookup.displayField ?? target.def.titleField;
      const titleField = target.field(titleKey);
      if (!titleField || target.storage(titleField) === 'computed') continue;
      const { rows } = await target.repo.list(systemRepo(repo), {
        where: sql`${target.repo.column('id')} = any(${sql.param(ids)}::uuid[])`,
        limit: ids.length,
        noTotal: true,
        includeDeleted: true,
      });
      out[f.key] = Object.fromEntries(
        rows.map((r) => [r.id, asText(flatValues(target, r)[titleKey] ?? '')]),
      );
    }
    return out;
  }

  /** Rollup values (sum/count/min/max/avg over child rows) for a page of parents. */
  private async rollups(repo: RepoContext, model: EntityModel, rows: DynamicRow[]) {
    const out = new Map<string, Record<string, unknown>>();
    const models = this.modelsCache!;
    const ids = rows.map((r) => r.id);
    for (const f of model.def.fields) {
      if (f.type !== 'rollup' || !f.rollup || !ids.length) continue;
      const tableField = model.field(f.rollup.child);
      if (!tableField?.table) continue;
      const child = models.get(tableField.table.entity);
      const parent = child.repo.column(tableField.table.parentField);
      const op = f.rollup.op;
      const target =
        op === 'count' ? sql`count(*)` : sql`${sql.raw(op)}(${child.resolve(f.rollup.field).expr})`;
      const result = await repo.tx.execute<{ parent: string; value: unknown }>(
        sql`select ${parent} as parent, ${target} as value from ${sql.identifier(child.def.table)} ${child.repo.alias}
            where ${parent} = any(${sql.param(ids)}::uuid[]) and ${child.repo.column('deleted_at')} is null
              and ${child.repo.column('tenant_id')} = ${repo.tenantId}::uuid
            group by ${parent}`,
      );
      for (const r of result.rows) {
        const entry = out.get(r.parent) ?? {};
        entry[f.key] =
          op === 'count' ? Number(r.value) : outputValue({ ...f, type: 'decimal' }, r.value);
        out.set(r.parent, entry);
      }
      for (const id of ids) {
        const entry = out.get(id) ?? {};
        entry[f.key] ??= op === 'count' || op === 'sum' ? (op === 'count' ? 0 : '0.0000') : null;
        out.set(id, entry);
      }
    }
    return out;
  }
}

// ------------------------------------------------------------------ helpers

function fieldLevel(access: EffectivePermissions | null, model: EntityModel, f: FieldDefinition) {
  if (!access) return 'edit';
  const eff = fieldAccess(access, model.def.permissionsKey);
  const name = f.storage === 'cf' ? `cf.${f.key}` : f.key;
  return eff.fields[name] ?? eff.defaultLevel;
}

/** Display text of a field value. */
function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value) ?? '';
}

function outputSystem(key: string, value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (key === 'version') return Number(value);
  return value;
}

const isExprObject = (v: unknown) => typeof v === 'object' && v !== null;

/** Expression variables (03 §4.1) from loosely typed record values. */
function ctxFor(input: Record<string, unknown>) {
  return exprContext(input as unknown as Parameters<typeof exprContext>[0]);
}

function safeEval(expr: Expr, data: unknown): unknown {
  try {
    return evaluate(expr, data as ExprValue, { trusted: true });
  } catch {
    return null;
  }
}

function safeCondition(expr: Expr, data: unknown): boolean {
  try {
    return evaluateCondition(expr, data as ExprValue, { trusted: true });
  } catch {
    return false;
  }
}

function staticDefault(f: FieldDefinition): unknown {
  return isExprObject(f.default) ? undefined : (f.default ?? null);
}

/** A formula's value, normalized like a stored value of the formula's output (money → 2dp). */
function formulaValue(
  f: FieldDefinition,
  record: Record<string, unknown>,
  context: Record<string, unknown>,
): unknown {
  const value = safeEval(f.formula as Expr, ctxFor({ ...context, record }));
  const json = toJsonValue(value as never);
  if (json === null || json === undefined) return null;
  if (typeof json === 'string' && /^-?\d+(\.\d+)?$/.test(json)) {
    const scale = f.precision ?? 2;
    return outputValue({ ...f, type: 'decimal', precision: scale }, json);
  }
  return json;
}
