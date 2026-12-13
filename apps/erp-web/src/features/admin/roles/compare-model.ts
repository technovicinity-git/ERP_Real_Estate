// Role comparison (09 §2.6 #9, P1-04c): two roles side by side, permission by permission and
// field by field. Pure, so it can be unit-tested and reused by the import preview.
import type { FieldAccessLevel, GrantBrief, RoleDetail } from '@nexus/contracts';

export interface CompareRow {
  key: string;
  a: GrantBrief | null;
  b: GrantBrief | null;
  same: boolean;
}

export interface FieldCompareRow {
  entity: string;
  field: string;
  a: FieldAccessLevel | null;
  b: FieldAccessLevel | null;
  same: boolean;
}

const briefOf = (g: RoleDetail['grants'][number]): GrantBrief => ({
  scope: g.scope,
  amountLimit: g.amountLimit ?? null,
  restricted: g.conditions != null || g.timeWindow != null,
});

/** Every key either role grants, sorted; Super Admin holds everything (`all`). */
export function compareGrants(a: RoleDetail, b: RoleDetail): CompareRow[] {
  const ma = new Map(a.grants.map((g) => [g.key, g]));
  const mb = new Map(b.grants.map((g) => [g.key, g]));
  return [...new Set([...ma.keys(), ...mb.keys()])].sort().map((key) => {
    const ga = ma.get(key);
    const gb = mb.get(key);
    return {
      key,
      a: ga ? briefOf(ga) : null,
      b: gb ? briefOf(gb) : null,
      // Restrictions are compared in full, not only "has some".
      same: JSON.stringify(ga ?? null) === JSON.stringify(gb ?? null),
    };
  });
}

/** Field rules of either role (no rule = edit). */
export function compareFields(a: RoleDetail, b: RoleDetail): FieldCompareRow[] {
  const id = (r: { entity: string; field: string }) => `${r.entity}\u0000${r.field}`;
  const ma = new Map(a.fieldAccess.map((r) => [id(r), r]));
  const mb = new Map(b.fieldAccess.map((r) => [id(r), r]));
  return [...new Set([...ma.keys(), ...mb.keys()])].sort().map((k) => {
    const ra = ma.get(k);
    const rb = mb.get(k);
    const { entity, field } = (ra ?? rb)!;
    const la = ra?.access ?? null;
    const lb = rb?.access ?? null;
    return { entity, field, a: la, b: lb, same: (la ?? 'edit') === (lb ?? 'edit') };
  });
}
