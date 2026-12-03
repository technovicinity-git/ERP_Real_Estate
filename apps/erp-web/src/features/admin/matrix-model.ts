// The role editor's working copy of a role's grants (09 §2.6 #2–#5): which permission keys are
// on, with their scope and amount limit. Pure functions, so the matrix, the resources tab and
// the save bar share one state and can be unit-tested.
import type {
  AdminCatalogResponse,
  CatalogPermission,
  DataScope,
  RoleGrant,
} from '@nexus/contracts';

export interface GrantState {
  scope: DataScope;
  /** Decimal string, or null for no limit. */
  amountLimit: string | null;
  /** Kept as-is (edited in P1-04c). */
  conditions?: unknown;
  timeWindow?: unknown;
}

export type MatrixState = ReadonlyMap<string, GrantState>;

/** Matrix columns, in this order; any other action is shown in the "Other" cell. */
export const MATRIX_ACTIONS = [
  'read',
  'create',
  'update',
  'delete',
  'approve',
  'post',
  'cancel',
  'export',
  'print',
] as const;

/** Scopes an admin may pick for a staff permission (portal permissions are always `self`). */
export const STAFF_SCOPES: readonly DataScope[] = [
  'own',
  'team',
  'branch',
  'project',
  'company',
  'all',
];

export function fromGrants(grants: readonly RoleGrant[]): MatrixState {
  return new Map(
    grants.map((g) => [
      g.key,
      {
        scope: g.scope,
        amountLimit: g.amountLimit ?? null,
        ...(g.conditions !== undefined ? { conditions: g.conditions } : {}),
        ...(g.timeWindow !== undefined ? { timeWindow: g.timeWindow } : {}),
      },
    ]),
  );
}

export function toGrants(state: MatrixState): RoleGrant[] {
  return [...state.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, g]) => ({
      key,
      scope: g.scope,
      amountLimit: g.amountLimit,
      ...(g.conditions !== undefined ? { conditions: g.conditions } : {}),
      ...(g.timeWindow !== undefined ? { timeWindow: g.timeWindow } : {}),
    }));
}

/** The scope a newly ticked permission gets. */
export function defaultScope(p: CatalogPermission, rowScope: DataScope | null): DataScope {
  if (p.portal) return 'self';
  if (!p.supportsScope) return 'all';
  return rowScope ?? 'company';
}

export function toggle(
  state: MatrixState,
  p: CatalogPermission,
  on: boolean,
  rowScope: DataScope | null,
): MatrixState {
  const next = new Map(state);
  if (on) next.set(p.key, { scope: defaultScope(p, rowScope), amountLimit: null });
  else next.delete(p.key);
  return next;
}

/** Ticks or clears several permissions at once ("select all in module"). */
export function setMany(
  state: MatrixState,
  permissions: readonly CatalogPermission[],
  on: boolean,
): MatrixState {
  let next: MatrixState = state;
  for (const p of permissions) {
    if (on === next.has(p.key)) continue;
    next = toggle(next, p, on, null);
  }
  return next;
}

/** One scope for every ticked action of an entity row (portal / scope-less keys unchanged). */
export function setRowScope(
  state: MatrixState,
  permissions: readonly CatalogPermission[],
  scope: DataScope,
): MatrixState {
  const next = new Map(state);
  for (const p of permissions) {
    const g = next.get(p.key);
    if (g && !p.portal && p.supportsScope) next.set(p.key, { ...g, scope });
  }
  return next;
}

export function setLimit(state: MatrixState, key: string, amountLimit: string | null): MatrixState {
  const g = state.get(key);
  if (!g) return state;
  const next = new Map(state);
  next.set(key, { ...g, amountLimit: amountLimit === '' ? null : amountLimit });
  return next;
}

/** The scope shown for a row: shared by its ticked staff actions, or null when mixed/none. */
export function rowScope(
  state: MatrixState,
  permissions: readonly CatalogPermission[],
): DataScope | null {
  const scopes = new Set(
    permissions
      .filter((p) => !p.portal && p.supportsScope && state.has(p.key))
      .map((p) => state.get(p.key)!.scope),
  );
  return scopes.size === 1 ? [...scopes][0]! : null;
}

/** How many permission keys differ from the saved role (for "N unsaved changes"). */
export function changeCount(saved: MatrixState, current: MatrixState): number {
  let n = 0;
  for (const key of new Set([...saved.keys(), ...current.keys()])) {
    const a = saved.get(key);
    const b = current.get(key);
    if (!a || !b || a.scope !== b.scope || (a.amountLimit ?? null) !== (b.amountLimit ?? null)) n++;
  }
  return n;
}

/** Matrix columns split into standard ones and the rest ("Other"). */
export function splitActions(permissions: readonly CatalogPermission[]) {
  const standard = new Map<string, CatalogPermission>();
  const other: CatalogPermission[] = [];
  for (const p of permissions) {
    if ((MATRIX_ACTIONS as readonly string[]).includes(p.action)) standard.set(p.action, p);
    else other.push(p);
  }
  return { standard, other };
}

/** Entities and resources that match a search (label in either language, or key). */
export function filterCatalog(
  catalog: AdminCatalogResponse,
  query: string,
): AdminCatalogResponse['modules'] {
  const q = query.trim().toLowerCase();
  if (!q) return catalog.modules;
  const hit = (key: string, label: { en: string; bn?: string | undefined }) =>
    key.toLowerCase().includes(q) ||
    label.en.toLowerCase().includes(q) ||
    (label.bn ?? '').includes(query.trim());
  return catalog.modules
    .map((m) => ({
      ...m,
      entities: m.entities.filter(
        (e) => hit(e.key, e.label) || e.permissions.some((p) => hit(p.key, p.label)),
      ),
      resources: m.resources.filter((r) => hit(r.key, r.label)),
    }))
    .filter((m) => m.entities.length || m.resources.length);
}
