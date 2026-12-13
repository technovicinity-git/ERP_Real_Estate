// Usage figures for heartbeats (05 §4): active users (seen in 24 h), named (active) users,
// companies. Read with the app role inside the instance tenant (RLS applies).
import { readFile, statfs } from 'node:fs/promises';

import { companies, type Database, sessions, users, withTenant } from '@nexus/db';
import { and, count, countDistinct, eq, gt, isNull, sql } from 'drizzle-orm';

export interface Usage {
  activeUsers: number;
  namedUsers: number;
  companies: number;
  /** Data disk (the license state directory's file system), for the disk rule (04 §6). */
  diskFreeMb?: number;
  diskTotalMb?: number;
  /** The nightly backup (P9-07): ok only when it, its offsite copy and the restore test passed. */
  lastBackup?: { at: string; ok: boolean };
}

/** A successful backup older than this counts as failed (the timer did not run). */
export const BACKUP_STALE_HOURS = 36;

interface Step {
  at: string;
  ok: boolean;
}

/**
 * The host's backup status file (`status/backup.json`, written by `nexus backup scheduled`) as
 * the heartbeat's `lastBackup` — {} when there is no file (no backup set up yet, or development).
 */
export async function readBackup(
  file: string | null,
  now = new Date(),
): Promise<Pick<Usage, 'lastBackup'>> {
  if (!file) return {};
  let s: {
    lastBackup?: Step | null;
    lastSuccessAt?: string | null;
    offsite?: Step | null;
    restoreTest?: Step | null;
  };
  try {
    s = JSON.parse(await readFile(file, 'utf8')) as typeof s;
  } catch {
    return {};
  }
  if (!s.lastBackup?.at || Number.isNaN(Date.parse(s.lastBackup.at))) return {};
  const fresh =
    !!s.lastSuccessAt &&
    now.getTime() - Date.parse(s.lastSuccessAt) <= BACKUP_STALE_HOURS * 3_600_000;
  const ok = s.lastBackup.ok && fresh && s.offsite?.ok !== false && s.restoreTest?.ok !== false;
  return { lastBackup: { at: new Date(s.lastBackup.at).toISOString(), ok } };
}

/** Free and total space of the file system holding `dir`; {} when it can't be read. */
export async function readDisk(dir: string): Promise<Pick<Usage, 'diskFreeMb' | 'diskTotalMb'>> {
  try {
    const s = await statfs(dir);
    const mb = (blocks: number) => Math.floor((blocks * s.bsize) / 1_048_576);
    return { diskFreeMb: mb(s.bavail), diskTotalMb: mb(s.blocks) };
  } catch {
    return {};
  }
}

export async function readUsage(
  db: Database,
  tenantCode: string,
  now = new Date(),
): Promise<Usage> {
  const { rows } = await db.execute<{ id: string | null }>(
    sql`select public.instance_tenant_id(${tenantCode}) as id`,
  );
  const tenantId = rows[0]?.id;
  if (!tenantId) return { activeUsers: 0, namedUsers: 0, companies: 0 };
  return withTenant({ db, tenantId }, async (tx) => {
    const since = new Date(now.getTime() - 86_400_000);
    const [active] = await tx
      .select({ n: countDistinct(sessions.userId) })
      .from(sessions)
      .where(and(gt(sessions.lastSeenAt, since), isNull(sessions.revokedAt)));
    const [named] = await tx
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.status, 'active'), isNull(users.deletedAt)));
    const [cos] = await tx
      .select({ n: count() })
      .from(companies)
      .where(isNull(companies.deletedAt));
    return { activeUsers: active?.n ?? 0, namedUsers: named?.n ?? 0, companies: cos?.n ?? 0 };
  });
}
