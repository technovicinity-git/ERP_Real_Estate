// Keeps audit_log partitions ahead (docs/06 §2, 09 §6, P1-06): at startup, and on an interval
// when one is given. In production erp-api only runs it at startup (`intervalMs: 0`); the
// worker's `audit.ensure_partitions` job runs it daily (P1-07).
// Never fatal — the default partition still takes rows — but a failure or a blocked month is
// logged loudly for the operator. Moves to a scheduled worker job with P1-07.
import { type AuditPartitionResult, type Database, ensureAuditPartitions } from '@nexus/db';
import type { Logger } from 'pino';

export const AUDIT_PARTITIONS_AHEAD = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PartitionKeeperOptions {
  /** 0 = only once (no interval). Default 24 h. */
  intervalMs?: number;
  ahead?: number;
  /** Injectable for tests. */
  ensure?: (db: Database, ahead: number) => Promise<AuditPartitionResult>;
}

/** Runs once now and then on an interval; returns `stop()`. */
export function startAuditPartitionKeeper(
  db: Database,
  logger: Pick<Logger, 'info' | 'warn' | 'error'>,
  options: PartitionKeeperOptions = {},
): { run: () => Promise<void>; stop: () => void } {
  const ahead = options.ahead ?? AUDIT_PARTITIONS_AHEAD;
  const ensure = options.ensure ?? ensureAuditPartitions;
  const run = async () => {
    try {
      const { created, blocked } = await ensure(db, ahead);
      if (created.length) logger.info({ created }, 'Audit log partitions created');
      if (blocked.length) {
        logger.warn(
          { blocked },
          'Audit rows sit in audit_log_default for these months; move them so partitions can be created',
        );
      }
    } catch (err) {
      logger.error(
        { err },
        'Creating audit log partitions failed (rows go to the default partition)',
      );
    }
  };
  void run();
  const interval = options.intervalMs ?? DAY_MS;
  const timer = interval > 0 ? setInterval(() => void run(), interval) : undefined;
  timer?.unref();
  return { run, stop: () => timer && clearInterval(timer) };
}
