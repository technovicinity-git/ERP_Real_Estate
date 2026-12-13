// Orphan cleanup (P1-08): a file uploaded but never attached to a record within a day is
// removed — its bytes deleted, its row kept (marked deleted) for the audit trail. Runs as the
// daily scheduled job `files.purge_orphans` (Auto by default, P1-07).
import { defineScheduledJob, type ScheduledJob } from '@nexus/core-events';
import { attachments, type Database, files, printRenders, withTenant } from '@nexus/db';
import { and, eq, isNull, lt, notExists, sql } from 'drizzle-orm';

import type { StorageDriver } from './storage.js';

export const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

export async function purgeOrphanFiles(
  db: Database,
  tenantId: string,
  driver: StorageDriver,
  now: Date = new Date(),
  limit = 500,
): Promise<{ purged: number }> {
  const cutoff = new Date(now.getTime() - ORPHAN_AGE_MS);
  return withTenant({ db, tenantId }, async (tx) => {
    const orphans = await tx
      .select({ id: files.id, key: files.storageKey })
      .from(files)
      .where(
        and(
          isNull(files.deletedAt),
          lt(files.createdAt, cutoff),
          eq(files.storage, driver.kind),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(attachments)
              .where(eq(attachments.fileId, files.id)),
          ),
          // Cached PDFs of print templates (P2-14) stay while the cache points at them.
          notExists(
            tx
              .select({ one: sql`1` })
              .from(printRenders)
              .where(eq(printRenders.fileId, files.id)),
          ),
        ),
      )
      .limit(limit)
      .for('update', { skipLocked: true });
    for (const orphan of orphans) {
      await driver.delete(orphan.key);
      await tx.update(files).set({ deletedAt: now }).where(eq(files.id, orphan.id));
    }
    return { purged: orphans.length };
  });
}

export function filesPurgeJob(driver: StorageDriver): ScheduledJob {
  return defineScheduledJob({
    key: 'files.purge_orphans',
    label: { en: 'Remove files never attached', bn: 'সংযুক্ত না করা ফাইল মুছে ফেলা' },
    everyMs: 24 * 60 * 60 * 1000,
    defaultMode: 'auto',
    run: ({ db, tenantId }) => purgeOrphanFiles(db, tenantId, driver),
  });
}
