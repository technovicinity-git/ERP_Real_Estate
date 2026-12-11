// P1-06: the partition keeper runs at once and on its interval, logs what it did, and never
// throws (a failure is logged; the default partition still takes rows).
import type { Database } from '@nexus/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { startAuditPartitionKeeper } from '../../src/audit/partition-keeper.js';

const db = {} as Database;
const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

afterEach(() => {
  vi.useRealTimers();
});

describe('startAuditPartitionKeeper', () => {
  it('runs now and then every interval, with the configured horizon', async () => {
    vi.useFakeTimers();
    const ensure = vi.fn().mockResolvedValue({ created: ['audit_log_y2027m03'], blocked: [] });
    const log = logger();
    const keeper = startAuditPartitionKeeper(db, log, { ensure, intervalMs: 1000, ahead: 4 });
    await vi.advanceTimersByTimeAsync(0);
    expect(ensure).toHaveBeenCalledWith(db, 4);
    expect(log.info).toHaveBeenCalledWith(
      { created: ['audit_log_y2027m03'] },
      'Audit log partitions created',
    );
    await vi.advanceTimersByTimeAsync(2500);
    expect(ensure).toHaveBeenCalledTimes(3);
    keeper.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ensure).toHaveBeenCalledTimes(3);
  });

  it('warns about blocked months and logs failures without throwing', async () => {
    const log = logger();
    const blocked = startAuditPartitionKeeper(db, log, {
      ensure: vi.fn().mockResolvedValue({ created: [], blocked: ['audit_log_y2030m04'] }),
    });
    await blocked.run();
    blocked.stop();
    expect(log.warn).toHaveBeenCalledWith({ blocked: ['audit_log_y2030m04'] }, expect.any(String));
    expect(log.info).not.toHaveBeenCalled();

    const failing = startAuditPartitionKeeper(db, log, {
      ensure: vi.fn().mockRejectedValue(new Error('db down')),
    });
    await expect(failing.run()).resolves.toBeUndefined();
    failing.stop();
    expect(log.error).toHaveBeenCalled();
  });
});
