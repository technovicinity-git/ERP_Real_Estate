// P1-10: the worker delivers queued messages.
import { IntegrationSecretBox, messageQueued } from '@nexus/core-messaging';
import type { Database } from '@nexus/db';
import type { PeriodEndService } from '@nexus/module-accounting';
import { describe, expect, it, vi } from 'vitest';

import { createCatalog, createRegistry } from '../../src/registry.js';

describe('worker registry', () => {
  it('subscribes core.deliver_message to core.message.queued', () => {
    const registry = createRegistry({} as Database, {
      secrets: new IntegrationSecretBox(Buffer.alloc(32, 1)),
    });
    expect(registry.handlersFor(messageQueued.type)).toEqual(['core.deliver_message']);
  });
});

describe('job catalog', () => {
  it('adds monthly depreciation when accounting runs; it skips while the feature is off', async () => {
    const storage = {} as Parameters<typeof createCatalog>[0];
    expect(createCatalog(storage).get('accounting.depreciation')).toBeUndefined();
    const runScheduled = vi.fn();
    const periodEnd = { runScheduled } as unknown as PeriodEndService;
    const job = createCatalog(storage, undefined, undefined, {
      periodEnd,
      enabled: () => false,
    }).get('accounting.depreciation');
    expect(job).toMatchObject({ defaultMode: 'auto', everyMs: 86_400_000 });
    expect(await job!.run({ db: {} as Database, tenantId: 't' })).toEqual({
      skipped: 'feature_off',
    });
    expect(runScheduled).not.toHaveBeenCalled();
  });
});
