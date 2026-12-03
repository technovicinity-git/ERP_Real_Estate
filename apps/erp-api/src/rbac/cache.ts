// Cache of compiled permissions (docs/09 §2.8): Valkey shared by every API instance, plus a
// small in-process LRU in front of it. Keys carry a per-tenant generation number; every RBAC
// change bumps it (INCR) and publishes `rbac:changed`, so every instance drops its local copies
// and the next request of any user reads fresh data (09 §2.7 "changes take effect immediately").
//
// Fail-safe: when Valkey can't be reached, callers compute from the database instead (no
// caching). Local entries live at most LOCAL_TTL_MS, which bounds staleness even if a pub/sub
// message is lost while Valkey is unreachable.
import type { EffectivePermissions } from '@nexus/core-auth';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

export interface CachedPermissions {
  value: EffectivePermissions;
  /** Epoch ms after which the value must be recompiled (an override or delegation ends). */
  validUntil: number;
}

export interface PermissionCache {
  get(tenantId: string, userId: string, companyId: string): Promise<CachedPermissions | null>;
  set(tenantId: string, userId: string, companyId: string, entry: CachedPermissions): Promise<void>;
  /** After an RBAC change has committed: every instance drops the tenant's cached permissions. */
  invalidate(tenantId: string): Promise<void>;
  close(): Promise<void>;
}

export const RBAC_CHANNEL = 'rbac:changed';
const VALKEY_TTL_SECONDS = 600;
const LOCAL_TTL_MS = 60_000;
const LOCAL_MAX = 1_000;

const genKey = (tenantId: string) => `rbac:${tenantId}:gen`;
const entryKey = (tenantId: string, gen: number, userId: string, companyId: string) =>
  `rbac:${tenantId}:v${gen}:${userId}:${companyId}`;

export class ValkeyPermissionCache implements PermissionCache {
  /** tenant → generation known to this instance. */
  private readonly generations = new Map<string, number>();
  /** Insertion-ordered map used as an LRU. */
  private readonly local = new Map<string, CachedPermissions & { storedAt: number }>();

  private constructor(
    private readonly redis: Redis,
    private readonly subscriber: Redis,
    private readonly log: Logger,
    private readonly now: () => number,
  ) {}

  /** `redis` for commands; a second connection is opened for the subscription. */
  static async create(
    redis: Redis,
    log: Logger,
    now: () => number = Date.now,
  ): Promise<ValkeyPermissionCache> {
    const subscriber = redis.duplicate();
    const cache = new ValkeyPermissionCache(redis, subscriber, log, now);
    subscriber.on('message', (_channel: string, message: string) => cache.onChanged(message));
    // After a reconnect messages may have been missed: forget what we knew.
    subscriber.on('ready', () => cache.forgetAll());
    subscriber.on('error', (err: unknown) => log.warn({ err }, 'RBAC cache subscriber error'));
    try {
      await subscriber.subscribe(RBAC_CHANNEL);
    } catch (err) {
      log.warn({ err }, 'RBAC cache could not subscribe; local cache disabled until it can');
    }
    return cache;
  }

  private onChanged(message: string): void {
    try {
      const { tenantId, gen } = JSON.parse(message) as { tenantId: string; gen: number };
      this.generations.set(tenantId, Math.max(gen, this.generations.get(tenantId) ?? 0));
      this.dropTenant(tenantId);
    } catch {
      this.forgetAll();
    }
  }

  private forgetAll(): void {
    this.generations.clear();
    this.local.clear();
  }

  private dropTenant(tenantId: string): void {
    for (const key of this.local.keys())
      if (key.startsWith(`rbac:${tenantId}:`)) this.local.delete(key);
  }

  private async generation(tenantId: string): Promise<number> {
    const known = this.generations.get(tenantId);
    if (known !== undefined && this.subscriber.status === 'ready') return known;
    const value = Number((await this.redis.get(genKey(tenantId))) ?? 0);
    this.generations.set(tenantId, value);
    return value;
  }

  async get(
    tenantId: string,
    userId: string,
    companyId: string,
  ): Promise<CachedPermissions | null> {
    try {
      const gen = await this.generation(tenantId);
      const key = entryKey(tenantId, gen, userId, companyId);
      const now = this.now();
      const hit = this.local.get(key);
      if (hit && now - hit.storedAt < LOCAL_TTL_MS && hit.validUntil > now) {
        this.local.delete(key); // refresh LRU position
        this.local.set(key, hit);
        return hit;
      }
      const raw = await this.redis.get(key);
      if (!raw) return null;
      const entry = JSON.parse(raw) as CachedPermissions;
      if (entry.validUntil <= now) return null;
      this.remember(key, entry);
      return entry;
    } catch (err) {
      this.log.warn({ err }, 'RBAC cache read failed; computing from the database');
      return null;
    }
  }

  async set(tenantId: string, userId: string, companyId: string, entry: CachedPermissions) {
    try {
      const gen = await this.generation(tenantId);
      const key = entryKey(tenantId, gen, userId, companyId);
      const seconds = Math.max(
        1,
        Math.min(VALKEY_TTL_SECONDS, Math.floor((entry.validUntil - this.now()) / 1000)),
      );
      await this.redis.set(key, JSON.stringify(entry), 'EX', seconds);
      this.remember(key, entry);
    } catch (err) {
      this.log.warn({ err }, 'RBAC cache write failed');
    }
  }

  private remember(key: string, entry: CachedPermissions): void {
    this.local.set(key, { ...entry, storedAt: this.now() });
    while (this.local.size > LOCAL_MAX) {
      const oldest = this.local.keys().next().value;
      if (oldest === undefined) break;
      this.local.delete(oldest);
    }
  }

  async invalidate(tenantId: string): Promise<void> {
    this.dropTenant(tenantId);
    this.generations.delete(tenantId);
    try {
      const gen = await this.redis.incr(genKey(tenantId));
      this.generations.set(tenantId, gen);
      await this.redis.publish(RBAC_CHANNEL, JSON.stringify({ tenantId, gen }));
    } catch (err) {
      // The change is committed; other instances catch up within LOCAL_TTL_MS at the latest.
      this.log.error({ err }, 'RBAC cache invalidation failed');
    }
  }

  async close(): Promise<void> {
    this.subscriber.disconnect();
    await Promise.resolve();
  }
}

/** In-process cache (tests, single instance without Valkey). */
export class MemoryPermissionCache implements PermissionCache {
  private readonly entries = new Map<string, CachedPermissions>();

  constructor(private readonly now: () => number = Date.now) {}

  get(tenantId: string, userId: string, companyId: string): Promise<CachedPermissions | null> {
    const entry = this.entries.get(`${tenantId}:${userId}:${companyId}`);
    return Promise.resolve(entry && entry.validUntil > this.now() ? entry : null);
  }

  set(tenantId: string, userId: string, companyId: string, entry: CachedPermissions) {
    this.entries.set(`${tenantId}:${userId}:${companyId}`, entry);
    return Promise.resolve();
  }

  invalidate(tenantId: string): Promise<void> {
    for (const key of this.entries.keys())
      if (key.startsWith(`${tenantId}:`)) this.entries.delete(key);
    return Promise.resolve();
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
