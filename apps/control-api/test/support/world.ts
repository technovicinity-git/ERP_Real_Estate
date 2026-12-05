// Control-api test world: a throwaway PostgreSQL (same roles as dev) with the control
// migrations, the app connected as `nexus_api`, a movable clock, in-memory counters, and a
// cookie-keeping browser that sends the CSRF header like control-web does.
import { CP_CSRF_COOKIE, CSRF_HEADER } from '@nexus/control-contracts';
import { base32Decode, hotp, totpStep } from '@nexus/core-auth';
import { createLogger, MemoryCounterStore, Readiness } from '@nexus/server-kit';
import type { Express, Router } from 'express';
import request, { type Response } from 'supertest';

import {
  startTestDatabase,
  type TestDatabase,
} from '../../../../packages/db/test/support/postgres.js';
import { createApp } from '../../src/app.js';
import { VendorAuthService } from '../../src/auth/service.js';
import type { ControlAuthConfig } from '../../src/config.js';
import { type ControlDbHandle, createControlDb, migrateControlDb } from '../../src/db/client.js';

export const AUTH: ControlAuthConfig = {
  idleTimeoutMinutes: 30,
  absoluteTimeoutHours: 12,
  maxFailedAttempts: 5,
  lockMinutes: 15,
  loginRatePerMinute: 100,
  cookieSecure: false,
  secretKey: Buffer.alloc(32, 9),
  mfaIssuer: 'Nexus Control',
};

export interface World {
  pg: TestDatabase;
  owner: ControlDbHandle;
  app: ControlDbHandle;
  clock: { now: Date; advanceMinutes(m: number): void };
  counters: MemoryCounterStore;
  close(): Promise<void>;
}

export async function startWorld(): Promise<World> {
  const pg = await startTestDatabase();
  await migrateControlDb(pg.ownerUrl);
  const clock = {
    now: new Date('2026-12-05T04:00:00Z'),
    advanceMinutes(m: number) {
      this.now = new Date(this.now.getTime() + m * 60_000);
    },
  };
  const owner = createControlDb(pg.ownerUrl, 2);
  const app = createControlDb(pg.appUrl, 5);
  return {
    pg,
    owner,
    app,
    clock,
    counters: new MemoryCounterStore(() => clock.now),
    async close() {
      await Promise.allSettled([owner.close(), app.close()]);
      await pg.stop();
    },
  };
}

export async function buildApp(
  world: World,
  options: { config?: Partial<ControlAuthConfig>; ipAllowlist?: string[]; routes?: Router } = {},
) {
  const auth = await VendorAuthService.create({
    db: world.app.db,
    counters: world.counters,
    config: { ...AUTH, ...options.config },
    now: () => world.clock.now,
  });
  const logger = createLogger({ logLevel: 'silent', nodeEnv: 'test', service: 'control-api' });
  const app = createApp({
    logger,
    readiness: new Readiness(),
    auth,
    counters: world.counters,
    ...(options.ipAllowlist ? { ipAllowlist: options.ipAllowlist } : {}),
    ...(options.routes ? { registerRoutes: (api: Router) => api.use(options.routes!) } : {}),
  });
  return { app, auth };
}

/** The current TOTP code of a secret at the world's clock (`offsetSteps` for the next one). */
export function totp(secret: string, at: Date, offsetSteps = 0): string {
  return hotp(base32Decode(secret), totpStep(at) + offsetSteps);
}

export class Browser {
  readonly cookies = new Map<string, string>();
  ip = '203.0.113.7';

  constructor(private readonly app: Express) {}

  private remember(res: Response) {
    const set = res.headers['set-cookie'] as unknown as string[] | undefined;
    for (const line of set ?? []) {
      const [pair] = line.split(';');
      const index = pair!.indexOf('=');
      const name = pair!.slice(0, index);
      const value = decodeURIComponent(pair!.slice(index + 1));
      if (/expires=Thu, 01 Jan 1970/i.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  private cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  }

  async get(path: string): Promise<Response> {
    return this.remember(
      await request(this.app)
        .get(`/cp/v1${path}`)
        .set({ Cookie: this.cookieHeader(), 'X-Forwarded-For': this.ip }),
    );
  }

  async post(
    path: string,
    body: object = {},
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const csrf = this.cookies.get(CP_CSRF_COOKIE);
    const res = await request(this.app)
      .post(`/cp/v1${path}`)
      .set({
        Cookie: this.cookieHeader(),
        'X-Forwarded-For': this.ip,
        ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
        ...headers,
      })
      .send(body);
    return this.remember(res);
  }

  /** CSRF cookie, then the password step. */
  async login(email: string, password: string): Promise<Response> {
    await this.get('/auth/csrf');
    return this.post('/auth/login', { email, password });
  }
}
