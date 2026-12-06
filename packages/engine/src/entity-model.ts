// Runtime model of a metadata entity (P2-07): where each field lives (column / cf / child table
// / computed), its repository, and how a filter/sort path becomes SQL. Built from the
// effective metadata and cached per metadata hash.
import { AppError } from '@nexus/contracts';
import {
  type EffectiveMetadata,
  type EntityDefinition,
  type FieldDefinition,
  type ModuleSet,
  outputFieldValue,
} from '@nexus/core-metadata';
import {
  cfExpression,
  cfValueKind,
  columnType,
  type DynamicRepository,
  dynamicRepository,
  type DynamicRow,
  FilterFieldError,
  type RepoContext,
  type ResolvedField,
  type ValueKind,
} from '@nexus/db';
import { sql } from 'drizzle-orm';

export type Storage = 'column' | 'cf' | 'children' | 'computed';

export const SYSTEM_FIELDS: Record<string, ValueKind> = {
  id: 'uuid',
  created_at: 'timestamptz',
  updated_at: 'timestamptz',
  created_by: 'uuid',
  updated_by: 'uuid',
  version: 'numeric',
};

const JSON_TYPES = new Set(['multiselect', 'multilookup', 'files', 'json', 'geo']);

function kindOf(field: FieldDefinition): ValueKind {
  if (field.storage === 'cf') {
    const k = cfValueKind(field.type);
    return k === 'json' ? 'json' : k;
  }
  const type = columnType(field.type);
  if (type === 'uuid') return 'uuid';
  if (type === 'boolean') return 'boolean';
  if (type === 'date') return 'date';
  if (type?.startsWith('timestamp')) return 'timestamptz';
  if (type?.startsWith('numeric') || type === 'bigint') return 'numeric';
  if (type === 'jsonb') return 'json';
  return 'text';
}

export class EntityModel {
  readonly fields: Map<string, FieldDefinition>;
  readonly repo: DynamicRepository;

  constructor(
    readonly def: EntityDefinition,
    private readonly models: EntityModels,
  ) {
    this.fields = new Map(def.fields.map((f) => [f.key, f]));
    const columns = def.fields.filter((f) => this.storage(f) === 'column');
    this.repo = dynamicRepository({
      entity: def.permissionsKey,
      table: def.table,
      companyScoped: def.scope === 'company',
      columns: columns.map((f) => f.key),
      jsonColumns: columns.filter((f) => JSON_TYPES.has(f.type)).map((f) => f.key),
      ...(def.scopeFields
        ? {
            scopeColumns: {
              ...(def.scopeFields.project ? { project: def.scopeFields.project } : {}),
              ...(def.scopeFields.branch ? { branch: def.scopeFields.branch } : {}),
            },
          }
        : {}),
    });
  }

  get key() {
    return this.def.key;
  }

  /** Where a field's value lives. */
  storage(field: FieldDefinition): Storage {
    if (field.type === 'table') return 'children';
    if (field.type === 'rollup') return 'computed';
    if (field.storage === 'cf') return 'cf';
    // Custom tables have no column for formulas (computed on read); base tables store them.
    if (field.type === 'formula') return this.def.isCustom ? 'computed' : 'column';
    return 'column';
  }

  field(key: string): FieldDefinition | undefined {
    return this.fields.get(key);
  }

  /** Permission keys for an action; `write` is the module shorthand for create+update. */
  permissionKeys(
    action: 'read' | 'create' | 'update' | 'delete' | 'export' | 'import' | 'print',
  ): string[] {
    const pk = this.def.permissionsKey;
    return action === 'create' || action === 'update'
      ? [`${pk}.${action}`, `${pk}.write`]
      : [`${pk}.${action}`];
  }

  /** SQL for a filter/sort path: `code`, `cf.facing`, `project_id.name`, system fields. */
  resolve(path: string, aliasName: 't' | 'l' = 't'): ResolvedField & { field?: FieldDefinition } {
    const alias = sql`${sql.identifier(aliasName)}`;
    const [first, second] = path.split('.') as [string, string | undefined];
    if (first === 'cf') {
      const f = second ? this.field(second) : undefined;
      if (!f || f.storage !== 'cf')
        throw new FilterFieldError(path, `Unknown custom field "${path}"`);
      return this.resolveField(f, aliasName);
    }
    if (!second && SYSTEM_FIELDS[first]) {
      return { expr: sql`${alias}.${sql.identifier(first)}`, kind: SYSTEM_FIELDS[first] };
    }
    const f = this.field(first);
    if (!f) throw new FilterFieldError(path, `Unknown field "${path}"`);
    if (!second) return this.resolveField(f, aliasName);
    // One level through a lookup: a correlated subquery on the target's table.
    if (f.type !== 'lookup' || !f.lookup || this.storage(f) !== 'column') {
      throw new FilterFieldError(path, `"${first}" is not a lookup`);
    }
    const target = this.models.find(f.lookup.entity);
    if (!target) throw new FilterFieldError(path, `Unknown entity ${f.lookup.entity}`);
    if (aliasName === 'l') throw new FilterFieldError(path, 'One level of lookup only');
    const inner = sql`${sql.identifier('l')}`;
    const resolved = target.resolve(second, 'l');
    if (second.includes('.')) throw new FilterFieldError(path, 'One level of lookup only');
    return {
      expr: sql`(select ${resolved.expr} from ${sql.identifier(target.def.table)} ${inner} where ${inner}."id" = ${alias}.${sql.identifier(f.key)})`,
      kind: resolved.kind,
      ...(resolved.field ? { field: resolved.field } : {}),
    };
  }

  private resolveField(
    f: FieldDefinition,
    aliasName: 't' | 'l',
  ): ResolvedField & { field: FieldDefinition } {
    const alias = sql`${sql.identifier(aliasName)}`;
    const storage = this.storage(f);
    if (storage === 'children' || storage === 'computed') {
      throw new FilterFieldError(f.key, `"${f.key}" is computed and can't be filtered or sorted`);
    }
    const expr =
      storage === 'cf'
        ? cfExpression(f.key, f.type, `"${aliasName}"`)
        : sql`${alias}.${sql.identifier(f.key)}`;
    return {
      expr,
      kind: kindOf(f),
      field: f,
      ...(f.type === 'multiselect' || f.type === 'multilookup' ? { array: true } : {}),
    };
  }
}

export class EntityModels {
  private readonly cache = new Map<string, EntityModel>();

  constructor(
    readonly metadata: EffectiveMetadata,
    readonly hash: string,
    private readonly modules: Pick<ModuleSet, 'itemMode'>,
  ) {}

  find(key: string): EntityModel | undefined {
    const cached = this.cache.get(key);
    if (cached) return cached;
    const def = this.metadata.entities.find((e) => e.key === key);
    if (!def) return undefined;
    const model = new EntityModel(def, this);
    this.cache.set(key, model);
    return model;
  }

  /** The model, or 404 / 402 when the license leaves the entity out (04 §3.3 "API"). */
  get(key: string): EntityModel {
    const model = this.find(key);
    if (model) return model;
    // Declared by a module/feature the license leaves out (unknown keys are 'active').
    const mode = this.modules.itemMode('entities', key);
    if (mode === 'off' || mode === 'hidden') {
      throw new AppError('MODULE_NOT_LICENSED', 'This feature is not part of your license');
    }
    throw new AppError('NOT_FOUND', `Unknown entity "${key}"`);
  }

  /** `readonly` when the owning feature was deselected with its data kept. */
  isReadonly(key: string): boolean {
    return this.metadata.readonly.includes(`entities:${key}`);
  }
}

// ------------------------------------------------------------------ record values

/** Same transaction, tenant and company — no row scope (titles, lookup checks, children). */
export function systemRepo(repo: RepoContext): RepoContext {
  return {
    tx: repo.tx,
    tenantId: repo.tenantId,
    companyId: repo.companyId,
    companyIds: repo.companyIds,
    userId: repo.userId,
    ...(repo.meta ? { meta: repo.meta } : {}),
  };
}

/** Flat field values of a stored row (columns + cf), as the API shows them. */
export function flatValues(model: EntityModel, row: DynamicRow): Record<string, unknown> {
  const out: Record<string, unknown> = { id: row.id };
  const cf = (row['cf'] ?? {}) as Record<string, unknown>;
  for (const f of model.def.fields) {
    const storage = model.storage(f);
    if (storage === 'column') out[f.key] = outputFieldValue(f, row[f.key]);
    else if (storage === 'cf') out[f.key] = outputFieldValue(f, cf[f.key]);
  }
  return out;
}

/** Record values → repository columns + `cf` patch (only stored fields). */
export function toStorage(
  model: EntityModel,
  values: Record<string, unknown>,
  partial = false,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const cf: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const f = model.field(k);
    if (!f) continue;
    const storage = model.storage(f);
    if (storage === 'column') out[k] = v;
    else if (storage === 'cf') cf[k] = v;
  }
  if (Object.keys(cf).length || !partial) out['cf'] = cf;
  return out;
}
