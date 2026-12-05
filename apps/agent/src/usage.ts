// Usage figures for heartbeats (05 §4): active users (seen in 24 h), named (active) users,
// companies. Read with the app role inside the instance tenant (RLS applies).
import { statfs } from 'node:fs/promises';

import { companies, type Database, sessions, users, withTenant } from '@nexus/db';
import { and, count, countDistinct, eq, gt, isNull, sql } from 'drizzle-orm';

export interface Usage {
  activeUsers: number;
  namedUsers: number;
  companies: number;
  /** Data disk (the license state directory's file system), for the disk rule (04 §6). */
  diskFreeMb?: number;
  diskTotalMb?: number;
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
