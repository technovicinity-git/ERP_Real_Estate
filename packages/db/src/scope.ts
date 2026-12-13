// Row scope → SQL (docs/09 §2.3, §2.8). The evaluator (@nexus/core-auth `scopeFilter`) says
// WHICH rows a permission reaches; this turns that into a WHERE predicate for a table. The
// repository (P1-05) injects it into every query, together with tenant RLS and company scope.
// A table that lacks the column a scope needs throws — a scope is never silently ignored.
import type { ScopePredicate, ScopeTerm } from '@nexus/contracts';
import { type AnyColumn, or, type SQL, sql } from 'drizzle-orm';

/** The columns of a table that scopes filter on. Omit those the table doesn't have. */
/** A drizzle column, or a column reference of a dynamic (metadata) table. */
export type ScopeColumn = AnyColumn | SQL;

export interface ScopeColumns {
  /** Who owns the row: `created_by`, or an owner column (salesperson…). Used by own/team. */
  owner?: ScopeColumn;
  branch?: ScopeColumn;
  project?: ScopeColumn;
  company?: ScopeColumn;
  /** The member/customer party the row belongs to (portal scope `self`). */
  party?: ScopeColumn;
}

export class ScopeColumnError extends Error {
  constructor(scope: ScopeTerm['kind'], column: keyof ScopeColumns) {
    super(`Scope "${scope}" needs the "${column}" column, which this table doesn't map`);
    this.name = 'ScopeColumnError';
  }
}

function need(columns: ScopeColumns, column: keyof ScopeColumns, scope: ScopeTerm['kind']) {
  const found = columns[column];
  if (!found) throw new ScopeColumnError(scope, column);
  return found;
}

const isIn = (column: ScopeColumn, ids: readonly string[]) =>
  ids.length ? sql`${column} = any(${sql.param([...ids])}::uuid[])` : sql`false`;

function termToSql(term: ScopeTerm, columns: ScopeColumns): SQL {
  switch (term.kind) {
    case 'own':
      return sql`${need(columns, 'owner', term.kind)} = ${term.userId}::uuid`;
    case 'team':
      return isIn(need(columns, 'owner', term.kind), term.userIds);
    case 'branch':
      return isIn(need(columns, 'branch', term.kind), term.branchIds);
    case 'project':
      return isIn(need(columns, 'project', term.kind), term.projectIds);
    case 'company':
      return sql`${need(columns, 'company', term.kind)} = ${term.companyId}::uuid`;
    case 'self':
      return sql`${need(columns, 'party', term.kind)} = ${term.partyId}::uuid`;
  }
}

/** `true`, `false`, or the OR of the predicate's terms. */
export function scopeToSql(predicate: ScopePredicate, columns: ScopeColumns): SQL {
  if (predicate.kind === 'all') return sql`true`;
  if (predicate.kind === 'none' || predicate.terms.length === 0) return sql`false`;
  const parts = predicate.terms.map((term) => termToSql(term, columns));
  return parts.length === 1 ? parts[0]! : or(...parts)!;
}
