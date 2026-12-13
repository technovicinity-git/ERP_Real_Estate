// Jobs every installation has (P1-07). Modules add theirs through their manifest's `jobs`.
import { ensureAuditPartitions } from '@nexus/db';

import { defineScheduledJob } from './jobs.js';

/** Keeps audit_log months 3 ahead (P1-06); was a timer in erp-api. */
export const auditPartitionsJob = defineScheduledJob({
  key: 'audit.ensure_partitions',
  label: { en: 'Prepare audit log months', bn: 'অডিট লগের মাস প্রস্তুত করা' },
  everyMs: 24 * 60 * 60 * 1000,
  defaultMode: 'auto',
  run: async ({ db }) => {
    const { created, blocked } = await ensureAuditPartitions(db, 3);
    return { created, blocked };
  },
});

export const SYSTEM_JOBS = [auditPartitionsJob];
