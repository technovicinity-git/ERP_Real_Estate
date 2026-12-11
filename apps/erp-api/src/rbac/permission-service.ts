// The effective permissions of a user in a company (docs/09 §2.8): from the cache, or loaded
// from the database and compiled by the pure evaluator in @nexus/core-auth.
import {
  compileEffective,
  type ConditionEvaluator,
  type EffectivePermissions,
} from '@nexus/core-auth';
import type { PermissionCatalog } from '@nexus/core-metadata';
import type { Database } from '@nexus/db';

import type { PermissionCache } from './cache.js';
import { loadPermissionInput, type RawPermissionInput } from './loader.js';

export interface PermissionServiceDeps {
  db: Database;
  catalog: PermissionCatalog;
  cache: PermissionCache;
  now?: () => Date;
  /** JSONLogic evaluator for grant conditions (P2-02). None: conditional grants never pass. */
  evaluator?: ConditionEvaluator;
}

const DAY_MS = 86_400_000;
const MAX_VALIDITY_MS = 600_000;

/**
 * Until when a compiled result stays correct: the next moment an override expires or a
 * delegation starts or ends (Dhaka midnight ± a day margin, recompiling early is harmless).
 */
function validUntil(input: RawPermissionInput, now: Date): number {
  const limits = [now.getTime() + MAX_VALIDITY_MS];
  for (const o of input.overrides ?? []) {
    if (o.expiresAt && o.expiresAt.getTime() > now.getTime()) limits.push(o.expiresAt.getTime());
  }
  for (const d of input.delegations ?? []) {
    for (const date of [d.startsOn, d.endsOn]) {
      // Start of that day in UTC minus 6 h (Dhaka) and the end of it: both are boundaries.
      const start = Date.parse(`${date}T00:00:00+06:00`);
      for (const t of [start, start + DAY_MS]) if (t > now.getTime()) limits.push(t);
    }
  }
  return Math.min(...limits);
}

export class PermissionService {
  private readonly now: () => Date;
  private catalogValue: PermissionCatalog;

  constructor(private readonly deps: PermissionServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.catalogValue = deps.catalog;
  }

  get catalog(): PermissionCatalog {
    return this.catalogValue;
  }

  /**
   * A new catalog after the effective metadata changed (a package added custom entities,
   * reports, workflow transitions… P2-04): compiled permissions are dropped.
   */
  async setCatalog(tenantId: string, catalog: PermissionCatalog): Promise<void> {
    this.catalogValue = catalog;
    await this.invalidate(tenantId);
  }

  get evaluator(): ConditionEvaluator | undefined {
    return this.deps.evaluator;
  }

  async forUser(
    tenantId: string,
    userId: string,
    companyId: string,
  ): Promise<EffectivePermissions> {
    const cached = await this.deps.cache.get(tenantId, userId, companyId);
    if (cached) return cached.value;
    const now = this.now();
    const input = await loadPermissionInput(this.deps.db, tenantId, userId, companyId, now);
    const value = compileEffective({ ...input, catalog: this.catalogValue, now });
    await this.deps.cache.set(tenantId, userId, companyId, {
      value,
      validUntil: validUntil(input, now),
    });
    return value;
  }

  /** Call after any RBAC write has committed. */
  invalidate(tenantId: string): Promise<void> {
    return this.deps.cache.invalidate(tenantId);
  }
}
