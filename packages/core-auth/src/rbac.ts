// Authorization engine (docs/09 §2). Pure: no database, no cache — erp-api loads the raw
// grants, `compileEffective` turns them into the user's effective permissions for one company,
// and `can` / `scopeFilter` / `fieldAccess` / `canTransition` answer questions about them.
// The compiled value is plain JSON, so it can be cached (Valkey) and shared between instances.
//
// Effective rule (09 §2.5): union of the grants of every active role assigned in this company
// (or in all companies), allow overrides and active delegations → explicit DENY overrides win →
// widest scope among grants → highest limit among grants → vendor-locked and unknown keys removed.
// Roles are never checked by name (AGENTS rule 12): only permission keys.
import {
  AppError,
  type BusinessDate,
  DATA_SCOPES,
  type DataScope,
  daysBetween,
  DEFAULT_TIME_ZONE,
  type ErrorDetail,
  FIELD_ACCESS_LEVELS,
  type FieldAccessLevel,
  money,
  type MoneyInput,
  type ScopePredicate,
  type ScopeTerm,
  toBusinessDate,
} from '@nexus/contracts';

export { DATA_SCOPES, type DataScope, FIELD_ACCESS_LEVELS, type FieldAccessLevel };
export type { ScopePredicate, ScopeTerm };

// ------------------------------------------------------------------ types

/** Optional time window of a grant (09 §2.3). Hours and weekdays are in the user's time zone. */
export interface TimeWindow {
  /** Allowed from–to, `HH:MM` 24h. `from > to` wraps midnight (22:00–06:00). */
  hours?: { from: string; to: string };
  /** Allowed days, 0 = Sunday … 6 = Saturday. */
  weekdays?: number[];
  /** Back-date control: the document date may be at most this many days before today. */
  maxBackdateDays?: number;
}

export type GrantSource =
  | { kind: 'super_admin' }
  | { kind: 'role'; roleId: string; roleKey: string }
  | { kind: 'override'; overrideId: string }
  | {
      kind: 'delegation';
      delegationId: string;
      fromUserId: string;
      roleId: string;
      roleKey: string;
    };

export interface Grant {
  key: string;
  scope: DataScope;
  /** JSONLogic (03 §4.1); evaluated by an injected evaluator — none = never passes. */
  conditions: unknown;
  /** Decimal string; null = no limit. */
  amountLimit: string | null;
  timeWindow: TimeWindow | null;
  source: GrantSource;
}

/** One permission row of a role (06 `role_permissions`). */
export interface RolePermissionInput {
  key: string;
  scope: DataScope;
  conditions?: unknown;
  amountLimit?: string | null;
  timeWindow?: TimeWindow | null;
}

export interface RoleInput {
  roleId: string;
  roleKey: string;
  isSuperAdmin: boolean;
  active: boolean;
  /** The assignment's company (06 `user_roles.company_id`); null = every company. */
  companyId: string | null;
  permissions: RolePermissionInput[];
  fieldAccess: { entity: string; field: string; access: FieldAccessLevel }[];
}

export interface OverrideInput {
  id: string;
  key: string;
  effect: 'allow' | 'deny';
  scope?: DataScope | null;
  amountLimit?: string | null;
  expiresAt?: Date | null;
}

export interface DelegationInput {
  id: string;
  fromUserId: string;
  /** `approvals` passes on only approve/workflow permissions; `roles` passes on everything. */
  kind: 'approvals' | 'roles';
  /** Inclusive business dates. */
  startsOn: BusinessDate;
  endsOn: BusinessDate;
  /** The delegator's roles being passed on (already narrowed to `role_ids` if set). */
  roles: RoleInput[];
}

/** Minimal catalog view (structurally a `PermissionCatalog` from @nexus/core-metadata). */
export interface CatalogView {
  readonly entries: readonly { key: string; vendorLocked: boolean }[];
}

export interface CompileInput {
  userId: string;
  companyId: string;
  /** The member's party (portal users, scope `self`). */
  partyId?: string | null;
  catalog: CatalogView;
  roles: RoleInput[];
  overrides?: OverrideInput[];
  delegations?: DelegationInput[];
  /** The user and every subordinate below them (manager_user_id, recursive). */
  teamUserIds?: string[];
  /** Branches in this company (user_company_access.branch_ids); null = all branches. */
  branchIds?: string[] | null;
  /** user_data_assignments of kind project. */
  projectIds?: string[];
  now: Date;
  timeZone?: string;
}

export interface EntityFieldAccess {
  /** Level of fields no rule mentions. */
  defaultLevel: FieldAccessLevel;
  fields: Record<string, FieldAccessLevel>;
}

/** Compiled permissions of a user in one company. Plain JSON (cacheable). */
export interface EffectivePermissions {
  userId: string;
  companyId: string;
  partyId: string | null;
  isSuperAdmin: boolean;
  timeZone: string;
  grants: Record<string, Grant[]>;
  /** By entity key (`re.unit`). Entities without an entry: no role touches them. */
  fieldAccess: Record<string, EntityFieldAccess>;
  data: { teamUserIds: string[]; branchIds: string[] | null; projectIds: string[] };
}

// ------------------------------------------------------------- compile

const LEVEL_RANK: Record<FieldAccessLevel, number> = { hidden: 0, mask: 1, read: 2, edit: 3 };
const wider = (a: FieldAccessLevel, b: FieldAccessLevel) =>
  LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b;

/** `re.unit.read` → entity `re.unit`; resource keys (`menu.…`) have no entity. */
function entityOf(key: string): string {
  return key.slice(0, key.lastIndexOf('.'));
}

function actionOf(key: string): string {
  return key.slice(key.lastIndexOf('.') + 1);
}

const isApprovalKey = (key: string) => key.startsWith('wf.') || actionOf(key) === 'approve';

export function compileEffective(input: CompileInput): EffectivePermissions {
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const today = toBusinessDate(input.now, timeZone);
  const allowedKeys = new Set(
    input.catalog.entries.filter((e) => !e.vendorLocked).map((e) => e.key),
  );
  const inCompany = (r: RoleInput) =>
    r.active && (r.companyId === null || r.companyId === input.companyId);
  const roles = input.roles.filter(inCompany);
  const overrides = (input.overrides ?? []).filter(
    (o) => !o.expiresAt || o.expiresAt.getTime() > input.now.getTime(),
  );
  const denied = new Set(overrides.filter((o) => o.effect === 'deny').map((o) => o.key));
  const isSuperAdmin = roles.some((r) => r.isSuperAdmin);

  const grants: Record<string, Grant[]> = {};
  const add = (grant: Grant) => {
    if (!allowedKeys.has(grant.key) || denied.has(grant.key)) return;
    (grants[grant.key] ??= []).push(grant);
  };
  const fromRole = (
    role: RoleInput,
    source: (role: RoleInput) => GrantSource,
    filter: (key: string) => boolean = () => true,
  ) => {
    for (const p of role.permissions) {
      if (!filter(p.key)) continue;
      add({
        key: p.key,
        scope: p.scope,
        conditions: p.conditions ?? null,
        amountLimit: p.amountLimit ?? null,
        timeWindow: p.timeWindow ?? null,
        source: source(role),
      });
    }
  };

  if (isSuperAdmin) {
    for (const key of allowedKeys) {
      add({
        key,
        scope: 'all',
        conditions: null,
        amountLimit: null,
        timeWindow: null,
        source: { kind: 'super_admin' },
      });
    }
  }
  for (const role of roles) {
    fromRole(role, (r) => ({ kind: 'role', roleId: r.roleId, roleKey: r.roleKey }));
  }
  for (const o of overrides) {
    if (o.effect !== 'allow') continue;
    add({
      key: o.key,
      scope: o.scope ?? 'company',
      conditions: null,
      amountLimit: o.amountLimit ?? null,
      timeWindow: null,
      source: { kind: 'override', overrideId: o.id },
    });
  }
  const activeDelegations = (input.delegations ?? []).filter(
    (d) => d.startsOn <= today && today <= d.endsOn,
  );
  for (const d of activeDelegations) {
    for (const role of d.roles.filter(inCompany)) {
      fromRole(
        role,
        (r) => ({
          kind: 'delegation',
          delegationId: d.id,
          fromUserId: d.fromUserId,
          roleId: r.roleId,
          roleKey: r.roleKey,
        }),
        d.kind === 'approvals' ? isApprovalKey : undefined,
      );
    }
  }

  // Field access (09 §2.4): every role that grants something on an entity contributes a level
  // per field (a field it has no rule for = edit); the most permissive wins. Super admins see
  // and edit everything (see `fieldAccess`).
  const fieldAccess: Record<string, EntityFieldAccess> = {};
  if (!isSuperAdmin) {
    const contributing = [
      ...roles,
      ...activeDelegations
        .filter((d) => d.kind === 'roles')
        .flatMap((d) => d.roles.filter(inCompany)),
    ];
    const byEntity = new Map<string, RoleInput[]>();
    for (const role of contributing) {
      const entities = new Set(
        role.permissions.filter((p) => grants[p.key]).map((p) => entityOf(p.key)),
      );
      for (const entity of entities) byEntity.set(entity, [...(byEntity.get(entity) ?? []), role]);
    }
    for (const [entity, entityRoles] of byEntity) {
      const named = new Set(
        entityRoles.flatMap((r) =>
          r.fieldAccess.filter((f) => f.entity === entity).map((f) => f.field),
        ),
      );
      const fields: Record<string, FieldAccessLevel> = {};
      for (const field of named) {
        fields[field] = entityRoles
          .map(
            (r) =>
              r.fieldAccess.find((f) => f.entity === entity && f.field === field)?.access ?? 'edit',
          )
          .reduce(wider);
      }
      fieldAccess[entity] = { defaultLevel: 'edit', fields };
    }
  }

  return {
    userId: input.userId,
    companyId: input.companyId,
    partyId: input.partyId ?? null,
    isSuperAdmin,
    timeZone,
    grants,
    fieldAccess,
    data: {
      teamUserIds: [...new Set([input.userId, ...(input.teamUserIds ?? [])])],
      branchIds: input.branchIds ?? null,
      projectIds: input.projectIds ?? [],
    },
  };
}

/** The permission keys the user holds (for `/auth/me`, menus, `useCan`). */
export function permissionKeys(eff: EffectivePermissions): string[] {
  return Object.keys(eff.grants).sort();
}

// ------------------------------------------------------------------ can

export type ConditionEvaluator = (
  conditions: unknown,
  data: { record?: Record<string, unknown>; user: { id: string } },
) => boolean;

export interface CanOptions {
  /**
   * The amount of the action (approve discount of…, post voucher of…). A grant with a limit
   * only passes with an amount ≤ the limit; without one it fails (fail closed).
   */
  amount?: MoneyInput;
  /** Ask "can they do this at all", ignoring amount limits (e.g. to show a button). */
  ignoreLimits?: boolean;
  record?: Record<string, unknown>;
  /** The document's business date, for back-date control. */
  documentDate?: BusinessDate;
  at?: Date;
  /** JSONLogic evaluator (P2-02). Without it, grants with conditions never pass. */
  evaluator?: ConditionEvaluator;
}

export type DenyReason = 'not_granted' | 'condition' | 'limit' | 'time_window';

export type CanResult = { allowed: true; grant: Grant } | { allowed: false; reason: DenyReason };

function localParts(at: Date, timeZone: string): { minutes: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

function inTimeWindow(
  window: TimeWindow,
  at: Date,
  timeZone: string,
  documentDate: BusinessDate | undefined,
): boolean {
  const { minutes, weekday } = localParts(at, timeZone);
  if (window.weekdays && !window.weekdays.includes(weekday)) return false;
  if (window.hours) {
    const from = toMinutes(window.hours.from);
    const to = toMinutes(window.hours.to);
    const inside = from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
    if (!inside) return false;
  }
  if (window.maxBackdateDays !== undefined) {
    if (!documentDate) return false; // fail closed: the caller must say which date
    const back = daysBetween(documentDate, toBusinessDate(at, timeZone));
    if (back > window.maxBackdateDays) return false;
  }
  return true;
}

function checkGrant(
  eff: EffectivePermissions,
  grant: Grant,
  options: CanOptions,
): DenyReason | null {
  if (grant.conditions !== null && grant.conditions !== undefined) {
    const ok =
      options.evaluator?.(grant.conditions, {
        ...(options.record ? { record: options.record } : {}),
        user: { id: eff.userId },
      }) ?? false;
    if (!ok) return 'condition';
  }
  if (grant.amountLimit !== null && !options.ignoreLimits) {
    if (options.amount === undefined) return 'limit';
    if (money(options.amount).greaterThan(money(grant.amountLimit))) return 'limit';
  }
  if (
    grant.timeWindow &&
    !inTimeWindow(grant.timeWindow, options.at ?? new Date(), eff.timeZone, options.documentDate)
  ) {
    return 'time_window';
  }
  return null;
}

/** Whether the user may do `key` now: any grant that passes its conditions, limit and window. */
export function can(eff: EffectivePermissions, key: string, options: CanOptions = {}): CanResult {
  const grants = eff.grants[key];
  if (!grants?.length) return { allowed: false, reason: 'not_granted' };
  let reason: DenyReason = 'not_granted';
  for (const grant of grants) {
    const failed = checkGrant(eff, grant, options);
    if (!failed) return { allowed: true, grant };
    reason = failed;
  }
  return { allowed: false, reason };
}

/** `can` for a workflow transition: permission `wf.<workflow>.<transition>` (09 §2.1). */
export function canTransition(
  eff: EffectivePermissions,
  workflowKey: string,
  transitionKey: string,
  options: CanOptions = {},
): CanResult {
  return can(eff, `wf.${workflowKey}.${transitionKey}`, options);
}

/** Throws FORBIDDEN unless `can` allows it. */
export function assertCan(eff: EffectivePermissions, key: string, options: CanOptions = {}): Grant {
  const result = can(eff, key, options);
  if (!result.allowed) {
    throw new AppError('FORBIDDEN', `You don't have permission for this (${key})`);
  }
  return result.grant;
}

// --------------------------------------------------------------- scope

/**
 * Which rows `key` reaches (09 §2.3). Widest wins across grants: `all` beats everything;
 * `company` covers every narrower scope in the company; `team` covers `own`. Several narrow
 * scopes (e.g. branch + project) combine with OR. Conditions/limits don't narrow rows.
 */
export function scopeFilter(eff: EffectivePermissions, key: string): ScopePredicate {
  const scopes = new Set((eff.grants[key] ?? []).map((g) => g.scope));
  if (scopes.size === 0) return { kind: 'none' };
  if (scopes.has('all')) return { kind: 'all' };
  const branchIsCompany = scopes.has('branch') && eff.data.branchIds === null;
  if (scopes.has('company') || branchIsCompany) {
    return { kind: 'any', terms: [{ kind: 'company', companyId: eff.companyId }] };
  }
  const terms: ScopeTerm[] = [];
  if (scopes.has('team')) terms.push({ kind: 'team', userIds: eff.data.teamUserIds });
  else if (scopes.has('own')) terms.push({ kind: 'own', userId: eff.userId });
  if (scopes.has('branch') && eff.data.branchIds?.length) {
    terms.push({ kind: 'branch', branchIds: eff.data.branchIds });
  }
  if (scopes.has('project') && eff.data.projectIds.length) {
    terms.push({ kind: 'project', projectIds: eff.data.projectIds });
  }
  if (scopes.has('self') && eff.partyId) terms.push({ kind: 'self', partyId: eff.partyId });
  return terms.length ? { kind: 'any', terms } : { kind: 'none' };
}

// --------------------------------------------------------------- fields

/** Field access for an entity (09 §2.4). Super admins and untouched rules: edit. */
export function fieldAccess(eff: EffectivePermissions, entity: string): EntityFieldAccess {
  if (eff.isSuperAdmin) return { defaultLevel: 'edit', fields: {} };
  return eff.fieldAccess[entity] ?? { defaultLevel: 'hidden', fields: {} };
}

export function fieldLevel(access: EntityFieldAccess, field: string): FieldAccessLevel {
  return access.fields[field] ?? access.defaultLevel;
}

/** `01712345678` → `*******5678` (09 §2.4): only the last four characters stay. */
export function maskValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean'
        ? value.toString()
        : '';
  return `${'*'.repeat(Math.max(5, text.length - 4))}${text.length > 4 ? text.slice(-4) : ''}`;
}

/**
 * Removes hidden fields and masks `mask` fields of each row. Custom fields (`cf` object) are
 * addressed as `cf.<name>`. The ONE function every outlet uses — API responses, exports,
 * reports and print data (09 §2.4) — so no outlet can apply looser rules than another.
 */
export function applyFieldAccess<T extends Record<string, unknown>>(
  rows: readonly T[],
  access: EntityFieldAccess,
): Record<string, unknown>[] {
  const apply = (row: Record<string, unknown>, prefix: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(row)) {
      const path = `${prefix}${field}`;
      if (
        !prefix &&
        field === 'cf' &&
        value &&
        typeof value === 'object' &&
        !Array.isArray(value)
      ) {
        // `cf` itself follows the entity default (fully hidden entity → no cf at all).
        if (fieldLevel(access, 'cf') !== 'hidden') {
          out[field] = apply(value as Record<string, unknown>, 'cf.');
        }
        continue;
      }
      const level = fieldLevel(access, path);
      if (level === 'hidden') continue;
      out[field] = level === 'mask' ? maskValue(value) : value;
    }
    return out;
  };
  return rows.map((row) => apply(row, ''));
}

/** Throws FIELD_FORBIDDEN for every input field the user can't edit (09 §2.4). */
export function assertWritable(input: Record<string, unknown>, access: EntityFieldAccess): void {
  const details: ErrorDetail[] = [];
  const check = (field: string) => {
    if (fieldLevel(access, field) !== 'edit') {
      details.push({ path: field, code: 'field_forbidden', message: `You can't change ${field}` });
    }
  };
  for (const [field, value] of Object.entries(input)) {
    if (field === 'cf' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const sub of Object.keys(value)) check(`cf.${sub}`);
    } else {
      check(field);
    }
  }
  if (details.length) {
    throw new AppError('FIELD_FORBIDDEN', "Some fields can't be changed by you", { details });
  }
}

// ------------------------------------------------------------- coverage

/** JSON with sorted keys, so equal restrictions compare equal whatever their key order. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const subset = (inner: readonly string[], outer: readonly string[]) => {
  const set = new Set(outer);
  return inner.every((v) => set.has(v));
};

/**
 * Whether `viewer`'s scope reaches every row `target`'s scope reaches. Relative scopes are
 * relative to their own user: the viewer's `own` never covers the target's `own`, but a
 * manager's `team` covers a subordinate's `own`/`team`.
 */
function scopeCovers(
  v: DataScope,
  t: DataScope,
  viewer: EffectivePermissions,
  target: EffectivePermissions,
): boolean {
  if (v === 'all') return true;
  const vCompany = v === 'company' || (v === 'branch' && viewer.data.branchIds === null);
  if (vCompany) return t !== 'all';
  switch (t) {
    case 'own':
      return v === 'team' && viewer.data.teamUserIds.includes(target.userId);
    case 'team':
      return v === 'team' && subset(target.data.teamUserIds, viewer.data.teamUserIds);
    case 'branch':
      return (
        v === 'branch' &&
        target.data.branchIds !== null &&
        subset(target.data.branchIds, viewer.data.branchIds ?? [])
      );
    case 'project':
      return v === 'project' && subset(target.data.projectIds, viewer.data.projectIds);
    default:
      return false;
  }
}

/** Whether one viewer grant allows at least what one target grant allows. */
function grantCovers(
  v: Grant,
  t: Grant,
  viewer: EffectivePermissions,
  target: EffectivePermissions,
): boolean {
  if (!scopeCovers(v.scope, t.scope, viewer, target)) return false;
  if (v.amountLimit !== null) {
    if (t.amountLimit === null) return false;
    if (money(t.amountLimit).greaterThan(money(v.amountLimit))) return false;
  }
  // A restriction the target doesn't have narrows the viewer: not covered.
  if (v.conditions != null && stableJson(v.conditions) !== stableJson(t.conditions)) return false;
  if (v.timeWindow != null && stableJson(v.timeWindow) !== stableJson(t.timeWindow)) return false;
  return true;
}

export interface Coverage {
  covered: boolean;
  /** Permission keys, and `field:<entity>.<field>` entries, the viewer doesn't cover. */
  missing: string[];
}

/**
 * Does `viewer` (in the same company) have at least the access of `target`? Used by "view as
 * user" (09 §2.6 #8): an administrator may only look through the eyes of someone whose access
 * they hold themselves — every key with a scope at least as wide, a limit at least as high,
 * no extra restriction, and field access at least as open — so view-as never reveals more.
 */
export function isCoveredBy(target: EffectivePermissions, viewer: EffectivePermissions): Coverage {
  if (viewer.isSuperAdmin) return { covered: true, missing: [] };
  const missing: string[] = [];
  if (target.isSuperAdmin) missing.push('super_admin');
  for (const [key, targetGrants] of Object.entries(target.grants)) {
    const viewerGrants = viewer.grants[key] ?? [];
    const ok = targetGrants.every((t) =>
      viewerGrants.some((v) => grantCovers(v, t, viewer, target)),
    );
    if (!ok) missing.push(key);
  }
  for (const entity of Object.keys(target.fieldAccess)) {
    // Already reported: every key of the entity is missing (e.g. `menu.*` resources).
    const keys = Object.keys(target.grants).filter((k) => entityOf(k) === entity);
    if (keys.every((k) => missing.includes(k))) continue;
    const t = fieldAccess(target, entity);
    const v = fieldAccess(viewer, entity);
    const fields = new Set([...Object.keys(t.fields), ...Object.keys(v.fields)]);
    if (LEVEL_RANK[t.defaultLevel] > LEVEL_RANK[v.defaultLevel]) missing.push(`field:${entity}.*`);
    for (const field of fields) {
      if (LEVEL_RANK[fieldLevel(t, field)] > LEVEL_RANK[fieldLevel(v, field)]) {
        missing.push(`field:${entity}.${field}`);
      }
    }
  }
  return { covered: missing.length === 0, missing: [...new Set(missing)].sort() };
}
