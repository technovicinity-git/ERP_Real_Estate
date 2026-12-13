// Monthly audit_log partitions (docs/06 §2, 09 §6, P1-06): kept `ahead` months ahead by the
// SECURITY DEFINER function of migration 0009, which the app role may call. erp-api runs this at
// startup and daily (the worker takes it over with P1-07). A "blocked" month already has rows in
// the default partition — an operator must move them before that month can get a partition.
import { sql } from 'drizzle-orm';

import type { Database } from './client.js';

export interface AuditPartitionResult {
  created: string[];
  blocked: string[];
}

export async function ensureAuditPartitions(
  db: Database,
  ahead = 3,
  from?: string,
): Promise<AuditPartitionResult> {
  const { rows } = await db.execute<{ partition_name: string; status: 'created' | 'blocked' }>(
    sql`select partition_name, status from public.audit_log_ensure_partitions(${ahead}::int, ${from ?? null}::date)`,
  );
  return {
    created: rows.filter((r) => r.status === 'created').map((r) => r.partition_name),
    blocked: rows.filter((r) => r.status === 'blocked').map((r) => r.partition_name),
  };
}
