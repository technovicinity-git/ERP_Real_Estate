// Tenant scoping for every query (docs/02-ARCHITECTURE.md §5, docs/06 §1 RLS row).
import { AppError } from '@nexus/contracts';
import { sql } from 'drizzle-orm';

import type { Database } from './client.js';

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface TenantContext {
  db: Database;
  tenantId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `fn` in a transaction scoped to one tenant. Sets `app.tenant_id` with
 * `set_config(..., is_local => true)` — the parameterized form of `SET LOCAL` — so the
 * setting ends with the transaction (commit or rollback) and can never leak to the next
 * user of a pooled connection. RLS policies then only expose that tenant's rows.
 */
export async function withTenant<T>(
  ctx: TenantContext,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  if (!UUID.test(ctx.tenantId)) {
    throw new AppError('BAD_REQUEST', `Invalid tenant id "${ctx.tenantId}"`);
  }
  return ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true)`);
    return fn(tx);
  });
}
