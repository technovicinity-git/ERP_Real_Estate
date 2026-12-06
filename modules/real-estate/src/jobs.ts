// Scheduled job of the real-estate module (P5-06): every 5 minutes, expired holds of every company
// of the tenant are released and their units are available again. Idempotent; rows another
// transaction holds are skipped and picked up on the next run. Structural shape: erp-worker wraps
// it with `defineScheduledJob` (core-events).
import { companies, type Database, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import { HOLD_EXPIRY_JOB } from './manifest.js';
import type { RealEstateService } from './service.js';

export interface HoldExpiryJobDeps {
  service: RealEstateService;
}

export function holdExpiryJob(deps: HoldExpiryJobDeps) {
  return {
    key: HOLD_EXPIRY_JOB,
    label: { en: 'Release expired unit holds', bn: 'মেয়াদোত্তীর্ণ ইউনিট হোল্ড ছেড়ে দেওয়া' },
    everyMs: 5 * 60 * 1000,
    defaultMode: 'auto' as const,
    async run(ctx: { db: Database; tenantId: string }) {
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
            deps.service.expireHolds({
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            }),
          );
          if (out.expired) results.push({ company: company.code, expired: out.expired });
        } catch (error) {
          // One company's problem doesn't stop the others.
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
