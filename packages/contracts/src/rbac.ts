// Authorization shapes shared by the evaluator (@nexus/core-auth), the repository / SQL layer
// (@nexus/db) and later the admin API (docs/09 §2).
import { z } from 'zod';

/** Row-level data scope of a grant (09 §2.3). `self` = the signed-in member's own records. */
export const DATA_SCOPES = ['self', 'own', 'team', 'branch', 'project', 'company', 'all'] as const;
export const DataScopeSchema = z.enum(DATA_SCOPES);
export type DataScope = z.infer<typeof DataScopeSchema>;

/** Field access (09 §2.4), from least to most permissive. */
export const FIELD_ACCESS_LEVELS = ['hidden', 'mask', 'read', 'edit'] as const;
export const FieldAccessLevelSchema = z.enum(FIELD_ACCESS_LEVELS);
export type FieldAccessLevel = z.infer<typeof FieldAccessLevelSchema>;

/** One way a row can be in scope; several terms combine with OR. */
export type ScopeTerm =
  | { kind: 'own'; userId: string }
  | { kind: 'team'; userIds: string[] }
  | { kind: 'branch'; branchIds: string[] }
  | { kind: 'project'; projectIds: string[] }
  | { kind: 'company'; companyId: string }
  | { kind: 'self'; partyId: string };

/** Which rows a permission reaches: all, none, or any of the terms. */
export type ScopePredicate =
  { kind: 'all' } | { kind: 'none' } | { kind: 'any'; terms: ScopeTerm[] };
