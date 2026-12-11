// P1-05 through HTTP: a route that uses `inTransaction` gets the signed-in user's row scope and
// field access, and the repository's 409 / 404 travel to the client in the 07 §2 format.
import { users } from '@nexus/db';
import { defineRepository } from '@nexus/db';
import { eq } from 'drizzle-orm';
import type { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { requirePermission } from '../../src/rbac/http.js';
import { inTransaction } from '../../src/repo-context.js';
import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

const userRepo = defineRepository({ table: users, entity: 'core.user' });
let world: AuthWorld;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
});

afterAll(async () => {
  await world?.close();
});

function routes(router: Router) {
  router.get('/probe/repo/users', requirePermission('core.user.read'), async (req, res) => {
    const { rows } = await inTransaction(
      req,
      world.app.db,
      { permission: 'core.user.read' },
      (repo) => userRepo.list(repo),
    );
    res.json({ usernames: rows.map((u) => u.username).sort() });
  });
  router.post('/probe/repo/users/:id', async (req, res) => {
    const body = req.body as { version: number; phone: string };
    const row = await inTransaction(
      req,
      world.app.db,
      { permission: 'core.user.update', entity: 'core.user' },
      (repo) => userRepo.update(repo, req.params.id, body.version, { phone: body.phone }),
    );
    res.json({ version: row.version });
  });
}

async function signIn(username: string, password: string) {
  const { app } = await buildAuthApp(world, { registerRoutes: routes });
  const b = new Browser(app);
  expect((await b.login(username, password)).status).toBe(200);
  return b;
}

describe('inTransaction', () => {
  it('a super admin’s scope reaches every user', async () => {
    const admin = await signIn(ADMIN.username, ADMIN.password);
    const res = await admin.get('/probe/repo/users');
    expect(res.body).toEqual({ usernames: [ADMIN.username, SALES.username].sort() });
  });

  it('updates with the optimistic lock: stale version → 409, out of scope → 404', async () => {
    const admin = await signIn(ADMIN.username, ADMIN.password);
    const [salma] = await world.owner.db.select().from(users).where(eq(users.id, world.salesId));
    const ok = await admin.post(`/probe/repo/users/${world.salesId}`, {
      version: salma!.version,
      phone: '01712345678',
    });
    expect(ok.body).toEqual({ version: salma!.version + 1 });
    const stale = await admin.post(`/probe/repo/users/${world.salesId}`, {
      version: salma!.version,
      phone: '01800000000',
    });
    const error = expectError(stale, 409, 'VERSION_CONFLICT');
    expect(error.details?.[0]?.message).toBe(`currentVersion=${salma!.version + 1}`);

    // Salma has no core.user.update: her scope is "none", so the row doesn't exist for her.
    const salmaBrowser = await signIn(SALES.username, SALES.password);
    expectError(
      await salmaBrowser.post(`/probe/repo/users/${world.adminId}`, { version: 1, phone: 'x' }),
      404,
      'NOT_FOUND',
    );
  });
});
