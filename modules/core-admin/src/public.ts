// core_admin's public service for other modules (AGENTS §3 rule 14): modules never write the shared
// master tables themselves. A real-estate project gets its own cost centre (real-estate §2.1).
import { newId, type RepoContext } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const costCenters = pgTable('cost_centers', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  companyId: uuid('company_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  updatedBy: uuid('updated_by'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  ccType: text('cc_type').notNull(),
});

export interface CostCenterInput {
  code: string;
  name: string;
  nameBn?: string | null;
  ccType?: 'project' | 'department' | 'branch' | 'other';
}

export interface CoreAdminPublic {
  /**
   * The company's cost centre with this code, created when missing (idempotent). Returns its
   * id. A cost centre keeps its own name once created (the client may rename it).
   */
  ensureCostCenter(repo: RepoContext, input: CostCenterInput): Promise<string>;
}

export const coreAdminPublic: CoreAdminPublic = {
  async ensureCostCenter(repo, input) {
    if (!repo.companyId) throw new Error('ensureCostCenter needs a company');
    const [found] = await repo.tx
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(
        and(
          eq(costCenters.companyId, repo.companyId),
          sql`lower(${costCenters.code}) = lower(${input.code})`,
          isNull(costCenters.deletedAt),
        ),
      )
      .limit(1);
    if (found) return found.id;
    const id = newId();
    const now = new Date();
    await repo.tx.insert(costCenters).values({
      id,
      tenantId: repo.tenantId,
      companyId: repo.companyId,
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
      code: input.code,
      name: input.name,
      nameBn: input.nameBn ?? null,
      ccType: input.ccType ?? 'project',
    });
    return id;
  },
};
