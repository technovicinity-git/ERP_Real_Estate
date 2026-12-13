// Short-lived counters in Valkey (09 §1): login rate limit per IP, failed-login counter for
// names that don't exist (so lockout looks the same for real and unknown accounts).
import type { Redis } from 'ioredis';

export interface CounterState {
  count: number;
  /** Seconds until the counter resets (0 when there is none). */
  ttlSeconds: number;
}

export interface CounterStore {
  /** Adds 1; the window starts with the first hit and lasts `windowSeconds`. */
  hit(key: string, windowSeconds: number): Promise<CounterState>;
  peek(key: string): Promise<CounterState>;
  reset(key: string): Promise<void>;
  ping(): Promise<void>;
}

export class ValkeyCounterStore implements CounterStore {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, windowSeconds: number): Promise<CounterState> {
    // EXPIRE … NX only sets the TTL on the first hit, so the window doesn't slide.
    const result = await this.redis
      .multi()
      .incr(key)
      .expire(key, windowSeconds, 'NX')
      .ttl(key)
      .exec();
    if (!result) throw new Error('Valkey transaction aborted');
    const [[incrError, count], , [ttlError, ttl]] = result as [
      [Error | null, number],
      unknown,
      [Error | null, number],
    ];
    const failure = incrError ?? ttlError;
    if (failure) throw failure;
    return { count, ttlSeconds: Math.max(0, ttl) };
  }

  async peek(key: string): Promise<CounterState> {
    const [count, ttl] = await Promise.all([this.redis.get(key), this.redis.ttl(key)]);
    return { count: Number(count ?? 0), ttlSeconds: Math.max(0, ttl) };
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async ping(): Promise<void> {
    await this.redis.ping();
  }
}

/** In-process implementation for tests (driven by the same clock as the service). */
export class MemoryCounterStore implements CounterStore {
  private readonly entries = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private live(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.resetAt <= this.now().getTime()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  private state(entry: { count: number; resetAt: number } | undefined): CounterState {
    if (!entry) return { count: 0, ttlSeconds: 0 };
    return {
      count: entry.count,
      ttlSeconds: Math.ceil((entry.resetAt - this.now().getTime()) / 1000),
    };
  }

  hit(key: string, windowSeconds: number): Promise<CounterState> {
    const entry = this.live(key) ?? {
      count: 0,
      resetAt: this.now().getTime() + windowSeconds * 1000,
    };
    entry.count += 1;
    this.entries.set(key, entry);
    return Promise.resolve(this.state(entry));
  }

  peek(key: string): Promise<CounterState> {
    return Promise.resolve(this.state(this.live(key)));
  }

  reset(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  ping(): Promise<void> {
    return Promise.resolve();
  }
}
