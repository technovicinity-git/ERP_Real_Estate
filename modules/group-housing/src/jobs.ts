// Daily reconciliation of every group project's joint account (§7, P5b-08): for each company of
// the tenant, each group project with a fund book is reconciled as the system (no user) and the
// run is stored; a difference shows on the joint account dashboard (needs-attention). One
// company's problem doesn't stop the others. Structural shape: erp-worker wraps it with
// `defineScheduledJob` (core-events).
import { companies, type Database, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import { type FundingService, RECONCILE_JOB } from './funding-service.js';

export interface ReconcileJobDeps {
  funding: FundingService;
  /** The funding feature is on (`modules.hasFeature('group_housing.funding')`). */
  enabled: () => boolean;
}

export function reconcileFundingJob(deps: ReconcileJobDeps) {
  return {
    key: RECONCILE_JOB,
    label: { en: 'Reconcile project joint accounts', bn: 'প্রকল্পের যৌথ হিসাব মিলানো' },
    everyMs: 24 * 60 * 60 * 1000,
    defaultMode: 'auto' as const,
    async run(ctx: { db: Database; tenantId: string }) {
      if (!deps.enabled()) return { skipped: 'feature_off' };
      const list = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
        tx
          .select({ id: companies.id, code: companies.code })
          .from(companies)
          .where(
            and(
              eq(companies.tenantId, ctx.tenantId),
              eq(companies.kind, 'company'),
              isNull(companies.deletedAt),
            ),
          ),
      );
      const results: Record<string, unknown>[] = [];
      for (const company of list) {
        try {
          const runs = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
            deps.funding.reconcileAll({
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            }),
          );
          if (runs.length) results.push({ company: company.code, runs });
        } catch (error) {
          results.push({
            company: company.code,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { companies: results };
    },
  };
}
