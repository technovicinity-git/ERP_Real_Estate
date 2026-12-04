// P1-10: the worker delivers queued messages.
import { IntegrationSecretBox, messageQueued } from '@nexus/core-messaging';
import type { Database } from '@nexus/db';
import { describe, expect, it } from 'vitest';

import { createRegistry } from '../../src/registry.js';

describe('worker registry', () => {
  it('subscribes core.deliver_message to core.message.queued', () => {
    const registry = createRegistry({} as Database, {
      secrets: new IntegrationSecretBox(Buffer.alloc(32, 1)),
    });
    expect(registry.handlersFor(messageQueued.type)).toEqual(['core.deliver_message']);
  });
});
