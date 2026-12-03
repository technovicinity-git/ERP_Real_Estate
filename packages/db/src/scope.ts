// Row scope → SQL (docs/09 §2.3, §2.8). The evaluator (@nexus/core-auth `scopeFilter`) says
// WHICH rows a permission reaches; this turns that into a WHERE predicate for a table. The
// repository (P1-05) injects it into every query, together with tenant RLS and company scope.
// A table that lacks the column a scope needs throws — a scope is never silently ignored.
import type { ScopePredicate, ScopeTerm } from '@nexus/contracts';
import { type AnyColumn, eq, inArray, or, type SQL, sql } from 'drizzle-orm';

/** The columns of a table that scopes filter on. Omit those the table doesn't have. */
export interface ScopeColumns {
  /** Who owns the row: `created_by`, or an owner column (salesperson…). Used by own/team. */
  owner?: AnyColumn;
  branch?: AnyColumn;
  project?: AnyColumn;
  company?: AnyColumn;
  /** The member/customer party the row belongs to (portal scope `self`). */
  party?: AnyColumn;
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

function termToSql(term: ScopeTerm, columns: ScopeColumns): SQL {
  switch (term.kind) {
    case 'own':
      return eq(need(columns, 'owner', term.kind), term.userId);
    case 'team':
      return inArray(need(columns, 'owner', term.kind), term.userIds);
    case 'branch':
      return inArray(need(columns, 'branch', term.kind), term.branchIds);
    case 'project':
      return inArray(need(columns, 'project', term.kind), term.projectIds);
    case 'company':
      return eq(need(columns, 'company', term.kind), term.companyId);
    case 'self':
      return eq(need(columns, 'party', term.kind), term.partyId);
  }
}

/** `true`, `false`, or the OR of the predicate's terms. */
export function scopeToSql(predicate: ScopePredicate, columns: ScopeColumns): SQL {
  if (predicate.kind === 'all') return sql`true`;
  if (predicate.kind === 'none' || predicate.terms.length === 0) return sql`false`;
  const parts = predicate.terms.map((term) => termToSql(term, columns));
  return parts.length === 1 ? parts[0]! : or(...parts)!;
}
