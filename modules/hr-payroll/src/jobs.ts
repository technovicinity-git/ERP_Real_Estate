// Scheduled job of the leave feature (P7-02): once a day, this year's leave balances of every
// active employee in every company of the tenant. Balances are recomputed from the leave type
// (yearly grant pro-rated for joiners, monthly at month-ends, earned leave by days worked) and
// last year's carry-forward, so a run is idempotent and a daily schedule covers both the yearly
// and the monthly accrual. The client admin can set it to Manual in platform settings (then
// "Run now" or the leave screen's accrual action run it).
// Structural shape: erp-worker wraps it with `defineScheduledJob` (core-events).
import { todayIn } from '@nexus/contracts';
import { companies, type Database, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import { LEAVE_ACCRUAL_JOB, type LeaveService } from './leave-service.js';
import type { PayrollService } from './payroll-service.js';

export interface LeaveAccrualJobDeps {
  leave: LeaveService;
  /** Leave licensed and enabled (`modules.hasFeature('hr_payroll.leave')`). */
  enabled: () => boolean;
}

export function leaveAccrualJob(deps: LeaveAccrualJobDeps) {
  return {
    key: LEAVE_ACCRUAL_JOB,
    label: { en: 'Leave balance accrual', bn: 'ছুটির ব্যালান্স জমা' },
    everyMs: 24 * 60 * 60 * 1000,
    defaultMode: 'auto' as const,
    async run(ctx: { db: Database; tenantId: string }) {
      if (!deps.enabled()) return { skipped: 'feature_off' };
      const year = Number(todayIn().slice(0, 4));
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
            deps.leave.accrue(
              {
                tx,
                tenantId: ctx.tenantId,
                companyId: company.id,
                companyIds: [company.id],
                userId: null,
              },
              year,
            ),
          );
          results.push({ company: company.code, ...out });
        } catch (error) {
          // One company's problem doesn't stop the others.
          results.push({
            company: company.code,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { year, companies: results };
    },
  };
}

/**
 * The worker's handler of `hr_payroll.payroll.compute_requested` (P7-05): computes the run, one
 * employee per transaction, as the user who asked for it.
 */
export function payrollComputeHandler(db: Database, payroll: PayrollService) {
  return async (
    payload: { runId: string; companyId: string },
    envelope: { tenantId: string; actorId: string | null },
  ) => {
    await payroll.compute(
      db,
      envelope.tenantId,
      payload.runId,
      payload.companyId,
      envelope.actorId,
    );
  };
}
