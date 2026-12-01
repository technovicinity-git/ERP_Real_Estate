// Readiness checks for dependencies. Valkey is added with the queue (P1-07), the license
// with packages/licensing (P3-05).
import type { DbHandle } from '@nexus/db';

import type { ReadinessCheck } from './health.js';

export function dbCheck(pool: DbHandle['pool']): ReadinessCheck {
  return async () => {
    await pool.query('select 1');
  };
}
