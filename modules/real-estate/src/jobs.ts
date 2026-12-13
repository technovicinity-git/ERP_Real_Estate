// Scheduled job of the real-estate module (P5-06): every 5 minutes, expired holds of every company
// of the tenant are released and their units are available again. Idempotent; rows another
// transaction holds are skipped and picked up on the next run. Structural shape: erp-worker wraps
// it with `defineScheduledJob` (core-events).
import { companies, type Database, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { AfterSaleService } from './after-sale-service.js';
import type { CollectionService } from './collection-service.js';
import { ADVANCE_APPLY_JOB, HOLD_EXPIRY_JOB, LATE_FEE_JOB, RENT_INVOICE_JOB } from './manifest.js';
import type { RentalService } from './rental-service.js';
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

export interface AdvanceApplyJobDeps {
  collections: CollectionService;
}

/**
 * Daily (P5-10): customer advances (over-payments) are applied to the dues that fell due, oldest
 * receipt first, in every company of the tenant. Idempotent: an applied advance is gone.
 */
export function advanceApplyJob(deps: AdvanceApplyJobDeps) {
  return {
    key: ADVANCE_APPLY_JOB,
    label: { en: 'Apply customer advances to due installments', bn: 'গ্রাহকের অগ্রিম কিস্তিতে সমন্বয়' },
    everyMs: 24 * 60 * 60 * 1000,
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
          const out = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, async (tx) => {
            const repo = {
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            };
            let applied = 0;
            for (const bookingId of await deps.collections.bookingsWithAdvance(repo)) {
              await deps.collections.applyAdvance(repo, bookingId);
              applied += 1;
            }
            return applied;
          });
          if (out) results.push({ company: company.code, bookings: out });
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

export interface LateFeeJobDeps {
  afterSale: AfterSaleService;
}

/**
 * Daily (P5-11): bookings whose dues stayed unpaid after their grace days get the late fee for
 * the month(s) not charged yet — one late-fee due per booking. Idempotent: each due remembers the
 * date it was charged through. Does nothing while the late fee setting is "none".
 */
export function lateFeeJob(deps: LateFeeJobDeps) {
  return {
    key: LATE_FEE_JOB,
    label: { en: 'Charge late fees', bn: 'বিলম্ব ফি ধার্য' },
    everyMs: 24 * 60 * 60 * 1000,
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
            deps.afterSale.chargeLateFees({
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            }),
          );
          if (out.charged) results.push({ company: company.code, ...out });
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

export interface RentInvoiceJobDeps {
  rental: RentalService;
  /** The feature `real_estate.rental` is on (nothing to bill otherwise). */
  enabled?: () => boolean;
}

/**
 * Daily (P5-15): every active lease gets the invoices of the months whose billing day came (rent
 * with its yearly escalation + service charge), each month once; leases past their end date are
 * ended. Idempotent (a month is invoiced once per lease).
 */
export function rentInvoiceJob(deps: RentInvoiceJobDeps) {
  return {
    key: RENT_INVOICE_JOB,
    label: { en: 'Raise monthly rent invoices', bn: 'মাসিক ভাড়ার চালান তৈরি' },
    everyMs: 24 * 60 * 60 * 1000,
    defaultMode: 'auto' as const,
    async run(ctx: { db: Database; tenantId: string }) {
      if (deps.enabled && !deps.enabled()) return { skipped: 'rental is off' };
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
            deps.rental.billAll({
              tx,
              tenantId: ctx.tenantId,
              companyId: company.id,
              companyIds: [company.id],
              userId: null,
            }),
          );
          if (out.invoices) results.push({ company: company.code, ...out });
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
