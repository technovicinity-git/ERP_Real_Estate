// The Valkey-backed counter store behind the login rate limit and unknown-name lockout,
// against a real Valkey 8.1 (the image of the dev stack and production compose).
import { Redis } from 'ioredis';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ValkeyCounterStore } from '../../src/auth/counters.js';

let container: StartedTestContainer;
let redis: Redis;
let store: ValkeyCounterStore;

beforeAll(async () => {
  container = await new GenericContainer('valkey/valkey:8.1')
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
  redis = new Redis({ host: container.getHost(), port: container.getMappedPort(6379) });
  store = new ValkeyCounterStore(redis);
});

afterAll(async () => {
  redis?.disconnect();
  await container?.stop();
});

describe('ValkeyCounterStore', () => {
  it('counts hits in a window that starts with the first hit', async () => {
    expect(await store.hit('rl:a', 60)).toEqual({ count: 1, ttlSeconds: 60 });
    const second = await store.hit('rl:a', 60);
    expect(second.count).toBe(2);
    expect(second.ttlSeconds).toBeGreaterThan(55);
    expect(await store.peek('rl:a')).toMatchObject({ count: 2 });
  });

  it('the window does not slide: later hits keep the first TTL', async () => {
    await store.hit('rl:b', 60);
    await redis.expire('rl:b', 5); // pretend 55 s passed
    const later = await store.hit('rl:b', 60);
    expect(later.ttlSeconds).toBeLessThanOrEqual(5);
  });

  it('expires, and can be reset', async () => {
    await store.hit('rl:c', 1);
    await new Promise((r) => setTimeout(r, 1_200));
    expect(await store.peek('rl:c')).toEqual({ count: 0, ttlSeconds: 0 });
    await store.hit('rl:d', 60);
    await store.reset('rl:d');
    expect((await store.peek('rl:d')).count).toBe(0);
  });

  it('answers PING (readiness)', async () => {
    await expect(store.ping()).resolves.toBeUndefined();
  });
});
