// Who may see / change a record's attachments (P1-08): the record's own permissions — its
// entity's `read` / `update` key AND its row scope — never a separate file permission. Each
// entity registers how to check that one of its records is in a scope; modules add theirs, core
// registers `core.user`. An entity nobody registered is refused (fail closed).
import { AppError } from '@nexus/contracts';
import { can, type EffectivePermissions, scopeFilter } from '@nexus/core-auth';
import { type Transaction, users } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { userScopeSql } from '../admin/queries.js';

export interface RecordAccessRule {
  entity: string;
  readPermission: string;
  writePermission: string;
  /**
   * The record if it exists and `predicate` reaches it: its company (null when the record isn't
   * company-scoped). `app.company_id` is set to the request's company before this runs.
   */
  find(
    tx: Transaction,
    recordId: string,
    predicate: ReturnType<typeof scopeFilter>,
  ): Promise<{ companyId: string | null } | null>;
}

export type AccessMode = 'read' | 'write';

export class RecordAccessRegistry {
  private readonly rules = new Map<string, RecordAccessRule>();
  /** Rules for metadata entities, made on demand by the generic entity service (P2-07). */
  private fallback: ((entity: string) => RecordAccessRule | undefined) | null = null;

  setFallback(fallback: (entity: string) => RecordAccessRule | undefined): this {
    this.fallback = fallback;
    return this;
  }

  register(rule: RecordAccessRule): this {
    if (this.rules.has(rule.entity)) throw new Error(`Record access for "${rule.entity}" twice`);
    this.rules.set(rule.entity, rule);
    return this;
  }

  /** The rule for an entity; an unknown entity doesn't exist for the API (404). */
  rule(entity: string): RecordAccessRule {
    const rule = this.rules.get(entity) ?? this.fallback?.(entity);
    if (!rule) throw new AppError('NOT_FOUND', `Unknown entity "${entity}"`);
    return rule;
  }

  has(entity: string): boolean {
    return this.rules.has(entity) || Boolean(this.fallback?.(entity));
  }

  /** The record if the user may read / write it; null otherwise (callers answer 404). */
  async check(
    tx: Transaction,
    access: EffectivePermissions,
    companyId: string,
    entity: string,
    recordId: string,
    mode: AccessMode,
  ): Promise<{ companyId: string | null } | null> {
    const rule = this.rule(entity);
    const permission = mode === 'read' ? rule.readPermission : rule.writePermission;
    if (!can(access, permission, { ignoreLimits: true }).allowed) return null;
    await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`);
    return rule.find(tx, recordId, scopeFilter(access, permission));
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Users (core_admin): the same row scope as the users list (P1-04b). */
export const coreUserAccess: RecordAccessRule = {
  entity: 'core.user',
  readPermission: 'core.user.read',
  writePermission: 'core.user.update',
  async find(tx, recordId, predicate) {
    if (!UUID.test(recordId)) return null;
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, recordId), isNull(users.deletedAt), userScopeSql(predicate)));
    return row ? { companyId: null } : null;
  },
};

export function createRecordAccess(): RecordAccessRegistry {
  return new RecordAccessRegistry().register(coreUserAccess);
}
