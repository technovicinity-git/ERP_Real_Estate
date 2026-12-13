// Readiness checks for dependencies. The license joins with packages/licensing (P3-05).
import type { DbHandle } from '@nexus/db';

import type { CounterStore } from './auth/counters.js';
import type { AuthService } from './auth/service.js';
import type { ReadinessCheck } from './health.js';

export function dbCheck(pool: DbHandle['pool']): ReadinessCheck {
  return async () => {
    await pool.query('select 1');
  };
}

/** Valkey answers PING (login rate limits and failure counters need it). */
export function valkeyCheck(counters: CounterStore): ReadinessCheck {
  return () => counters.ping();
}

/** The instance's tenant exists and is active (else: run db:seed / check ERP_TENANT_CODE). */
export function tenantCheck(auth: AuthService): ReadinessCheck {
  return () => auth.checkTenant();
}
