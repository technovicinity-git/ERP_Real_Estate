// Scheduled job of the fixed-assets feature (P4-08): once a day, last month's depreciation for
// every company of the tenant. Idempotent (one run per company and month), so a daily schedule
// posts on the first day of a month and skips afterwards. The client admin can set it to
// Manual in platform settings (then "Run now" or the Fixed assets screen's button run it).
// Structural shape: erp-worker wraps it with `defineScheduledJob` (core-events).
import { companies, type Database, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import { DEPRECIATION_JOB } from './manifest.js';
import type { PeriodEndService } from './period-end.js';

export interface DepreciationJobDeps {
  periodEnd: PeriodEndService;
  /** Fixed assets licensed and enabled (`modules.hasFeature('accounting.fixed_assets')`). */
  enabled: () => boolean;
}

export function depreciationJob(deps: DepreciationJobDeps) {
  return {
    key: DEPRECIATION_JOB,
    label: { en: 'Monthly depreciation of fixed assets', bn: 'স্থায়ী সম্পদের মাসিক অবচয়' },
    everyMs: 24 * 60 * 60 * 1000,
    defaultMode: 'auto' as const,
    async run(ctx: { db: Database; tenantId: string }) {
      if (!deps.enabled()) return { skipped: 'feature_off' };
      const list = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
        tx
          .select({ id: companies.id, code: companies.code })
          .from(companies)
          .where(and(eq(companies.tenantId, ctx.tenantId), isNull(companies.deletedAt))),
      );
      const results: Record<string, unknown>[] = [];
      for (const company of list) {
        try {
          const out = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
            deps.periodEnd.runScheduled({
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            }),
          );
          results.push({
            company: company.code,
            posted: out.run?.docNo ?? null,
            total: out.run?.total ?? null,
            skipped: out.skipped,
          });
        } catch (error) {
          // One company's problem (a locked period, a missing account) doesn't stop the others.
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
