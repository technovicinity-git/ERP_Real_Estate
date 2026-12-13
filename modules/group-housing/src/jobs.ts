// Daily reconciliation of every group project's joint account (§7, P5b-08): for each company of
// the tenant, each group project with a fund book is reconciled as the system (no user) and the
// run is stored; a difference shows on the joint account dashboard (needs-attention). One
// company's problem doesn't stop the others. Structural shape: erp-worker wraps it with
// `defineScheduledJob` (core-events).
import { companies, type Database, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { ExecutionService } from './execution-service.js';
import { type FundingService, RECONCILE_JOB } from './funding-service.js';
import { DEFAULTER_JOB, type ReplacementService } from './replacement-service.js';

export interface ReconcileJobDeps {
  funding: FundingService;
  /** The funding look-ahead (tasks soon due that the joint account can't fund; P5b-13). */
  execution?: ExecutionService;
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
          const repo = (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => ({
            tx,
            tenantId: ctx.tenantId,
            companyId: company.id,
            companyIds: [company.id],
            userId: null,
          });
          const runs = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
            deps.funding.reconcileAll(repo(tx)),
          );
          const lookAhead = deps.execution
            ? await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
                deps.execution!.lookAheadAll(repo(tx)),
              )
            : [];
          if (runs.length) results.push({ company: company.code, runs, lookAhead });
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

export interface FlagDefaultersJobDeps {
  replacements: ReplacementService;
  /** The replacement feature is on (`modules.hasFeature('group_housing.replacement')`). */
  enabled: () => boolean;
}

/**
 * Daily: roster members whose overdue installments reach the project's rule (months, or an
 * amount) become defaulters; members back in order are active again (§9, P5b-10).
 */
export function flagDefaultersJob(deps: FlagDefaultersJobDeps) {
  return {
    key: DEFAULTER_JOB,
    label: { en: 'Flag defaulting members', bn: 'খেলাপি সদস্য চিহ্নিত করা' },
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
          const projects = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
            deps.replacements.flagAll({
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            }),
          );
          if (projects.length) results.push({ company: company.code, projects });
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
