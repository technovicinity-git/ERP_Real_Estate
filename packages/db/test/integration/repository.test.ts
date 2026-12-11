// AC (P1-05): version conflict → 409, every write leaves an audit row with a diff, soft delete
// hides rows — plus tenant/company/row scope, cf merge and checks, system columns, unique clashes
// and rollback, against real PostgreSQL as the app role (RLS on).
import { AppError, type ScopePredicate } from '@nexus/contracts';
import { and, asc, eq } from 'drizzle-orm';
import { numeric, pgTable, text } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDb, type DbHandle } from '../../src/client.js';
import { standardColumns, tenantIsolation } from '../../src/columns.js';
import { newId } from '../../src/ids.js';
import { runMigrations } from '../../src/migrate.js';
import {
  auditDiff,
  checkCf,
  defineRepository,
  mergeCf,
  type RepoContext,
} from '../../src/repository.js';
import { auditLog } from '../../src/schema/core.js';
import { type Transaction, withTenant } from '../../src/tenant.js';
import { startTestDatabase, type TestDatabase } from '../support/postgres.js';

const items = pgTable(
  'repo_test_items',
  {
    ...standardColumns({ companyScoped: true }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }),
  },
  () => [tenantIsolation()],
);

const T1 = newId();
const T2 = newId();
const CO_A = newId();
const CO_B = newId();
const ALICE = newId();
const BOB = newId();

const cfValidator = vi.fn();
const repo = defineRepository({ table: items, entity: 'test.item', cfValidator });

let pg: TestDatabase;
let owner: DbHandle;
let app: DbHandle;

beforeAll(async () => {
  pg = await startTestDatabase();
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  app = createDb({ connectionString: pg.appUrl });
  // Created by the owner: default privileges (migration 0000) grant the app role DML.
  await owner.pool.query(`
    create table repo_test_items (
      id uuid primary key, tenant_id uuid not null, company_id uuid not null,
      created_at timestamptz not null default now(), created_by uuid,
      updated_at timestamptz not null default now(), updated_by uuid,
      version int not null default 1, deleted_at timestamptz, cf jsonb not null default '{}',
      code text not null, name text not null, amount numeric(18,2));
    create unique index repo_test_items_code_uq on repo_test_items (tenant_id, code)
      where deleted_at is null;
    alter table repo_test_items enable row level security;
    create policy tenant_isolation on repo_test_items as permissive for all to nexus_app
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg?.stop();
});

beforeEach(async () => {
  await owner.pool.query('delete from repo_test_items');
  cfValidator.mockReset();
});

/** Runs `fn` in one tenant transaction as `user` in company A (overridable). */
function as<R>(
  fn: (ctx: RepoContext) => Promise<R>,
  patch: Partial<Omit<RepoContext, 'tx'>> = {},
): Promise<R> {
  const tenantId = patch.tenantId ?? T1;
  return withTenant({ db: app.db, tenantId }, (tx: Transaction) =>
    fn({
      tx,
      tenantId,
      companyId: CO_A,
      companyIds: [CO_A, CO_B],
      userId: ALICE,
      meta: { ip: '203.0.113.1', userAgent: 'vitest', requestId: 'req-1' },
      ...patch,
    }),
  );
}

const auditRows = (recordId: string) =>
  owner.db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.entity, 'test.item'), eq(auditLog.recordId, recordId)))
    .orderBy(asc(auditLog.id));

const expectAppError = async (p: Promise<unknown>, code: string) => {
  const error = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
};

describe('insert', () => {
  it('sets the system columns itself and audits "create"', async () => {
    const row = await as((ctx) =>
      repo.insert(ctx, {
        code: 'U-1',
        name: 'Unit 1',
        amount: '1250000.50',
        cf: { zone: 'north' },
      }),
    );
    expect(row).toMatchObject({
      tenantId: T1,
      companyId: CO_A,
      createdBy: ALICE,
      updatedBy: ALICE,
      version: 1,
      deletedAt: null,
      amount: '1250000.50',
      cf: { zone: 'north' },
    });
    expect(cfValidator).toHaveBeenCalledWith({ zone: 'north' }, 'insert');
    const [audit] = await auditRows(row.id);
    expect(audit).toMatchObject({
      tenantId: T1,
      companyId: CO_A,
      userId: ALICE,
      action: 'create',
      before: null,
      diff: null,
      requestId: 'req-1',
    });
    expect(audit?.after).toMatchObject({ code: 'U-1', amount: '1250000.50', company_id: CO_A });
  });

  it('refuses system columns from the caller, and company data without a company', async () => {
    await expectAppError(
      as((ctx) => repo.insert(ctx, { code: 'X', name: 'X', version: 7 } as never)),
      'VALIDATION_FAILED',
    );
    await expectAppError(
      as((ctx) => repo.insert(ctx, { code: 'X', name: 'X' }), { companyId: null }),
      'BAD_REQUEST',
    );
  });

  it('a duplicate unique value is DUPLICATE (409)', async () => {
    await as((ctx) => repo.insert(ctx, { code: 'DUP', name: 'One' }));
    const error = await expectAppError(
      as((ctx) => repo.insert(ctx, { code: 'DUP', name: 'Two' })),
      'DUPLICATE',
    );
    expect(error.status).toBe(409);
  });
});

describe('update: optimistic lock and audit diff', () => {
  it('bumps the version and audits only the changed fields (custom fields as cf.<key>)', async () => {
    const row = await as((ctx) =>
      repo.insert(ctx, {
        code: 'U-2',
        name: 'Unit 2',
        amount: '100.00',
        cf: { zone: 'n', floor: 3 },
      }),
    );
    const updated = await as(
      (ctx) => repo.update(ctx, row.id, 1, { name: 'Unit 2A', cf: { zone: 's', floor: null } }),
      { userId: BOB },
    );
    expect(updated).toMatchObject({
      version: 2,
      name: 'Unit 2A',
      updatedBy: BOB,
      cf: { zone: 's' },
    });
    expect(cfValidator).toHaveBeenLastCalledWith({ zone: 's' }, 'update');
    const audits = await auditRows(row.id);
    expect(audits.map((a) => a.action)).toEqual(['create', 'update']);
    expect(audits[1]).toMatchObject({ userId: BOB });
    expect(audits[1]?.diff).toEqual({
      name: { from: 'Unit 2', to: 'Unit 2A' },
      'cf.zone': { from: 'n', to: 's' },
      'cf.floor': { from: 3, to: null },
    });
  });

  it('AC: a stale version is VERSION_CONFLICT (409) with the current version', async () => {
    const row = await as((ctx) => repo.insert(ctx, { code: 'U-3', name: 'Unit 3' }));
    await as((ctx) => repo.update(ctx, row.id, 1, { name: 'first' }));
    const error = await expectAppError(
      as((ctx) => repo.update(ctx, row.id, 1, { name: 'second' })),
      'VERSION_CONFLICT',
    );
    expect(error.status).toBe(409);
    expect(error.details?.[0]).toMatchObject({ path: 'version', message: 'currentVersion=2' });
    expect((await as((ctx) => repo.getById(ctx, row.id))).name).toBe('first');
  });

  it('AC: two parallel updates with the same version — exactly one wins', async () => {
    const row = await as((ctx) => repo.insert(ctx, { code: 'U-4', name: 'Unit 4' }));
    const results = await Promise.allSettled(
      ['a', 'b', 'c'].map((name) => as((ctx) => repo.update(ctx, row.id, 1, { name }))),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(lost.map((r) => (r.reason as AppError).code)).toEqual([
      'VERSION_CONFLICT',
      'VERSION_CONFLICT',
    ]);
    expect((await as((ctx) => repo.getById(ctx, row.id))).version).toBe(2);
  });

  it('nothing changed → no write, no version bump, no audit', async () => {
    const row = await as((ctx) => repo.insert(ctx, { code: 'U-5', name: 'Same', cf: { a: 1 } }));
    const same = await as((ctx) => repo.update(ctx, row.id, 1, { name: 'Same', cf: { a: 1 } }));
    expect(same.version).toBe(1);
    expect(await auditRows(row.id)).toHaveLength(1);
  });

  it('refuses system columns and passes the written fields to the field-access hook', async () => {
    const row = await as((ctx) => repo.insert(ctx, { code: 'U-6', name: 'Unit 6' }));
    await expectAppError(
      as((ctx) => repo.update(ctx, row.id, 1, { companyId: CO_B } as never)),
      'VALIDATION_FAILED',
    );
    const assertWritable = vi.fn(() => {
      throw new AppError('FIELD_FORBIDDEN', 'No');
    });
    await expectAppError(
      as((ctx) => repo.update(ctx, row.id, 1, { amount: '5.00', cf: { secret: 'x' } }), {
        assertWritable,
      }),
      'FIELD_FORBIDDEN',
    );
    expect(assertWritable).toHaveBeenCalledWith({ amount: '5.00', cf: { secret: 'x' } });
    expect((await as((ctx) => repo.getById(ctx, row.id))).amount).toBeNull();
  });
});

describe('AC: soft delete hides rows', () => {
  it('delete hides; includeDeleted shows; restore brings it back; all audited', async () => {
    const row = await as((ctx) => repo.insert(ctx, { code: 'D-1', name: 'To delete' }));
    const deleted = await as((ctx) => repo.softDelete(ctx, row.id, 1));
    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(deleted.version).toBe(2);

    expect(await as((ctx) => repo.findById(ctx, row.id))).toBeNull();
    await expectAppError(
      as((ctx) => repo.getById(ctx, row.id)),
      'NOT_FOUND',
    );
    expect((await as((ctx) => repo.list(ctx))).rows.map((r) => r.id)).not.toContain(row.id);
    expect(await as((ctx) => repo.findById(ctx, row.id, { includeDeleted: true }))).not.toBeNull();
    // Deleting again or updating a deleted row: not found.
    await expectAppError(
      as((ctx) => repo.softDelete(ctx, row.id, 2)),
      'NOT_FOUND',
    );
    await expectAppError(
      as((ctx) => repo.update(ctx, row.id, 2, { name: 'x' })),
      'NOT_FOUND',
    );

    const restored = await as((ctx) => repo.restore(ctx, row.id, 2));
    expect(restored).toMatchObject({ deletedAt: null, version: 3 });
    const audits = await auditRows(row.id);
    expect(audits.map((a) => a.action)).toEqual(['create', 'delete', 'restore']);
    expect(Object.keys(audits[1]?.diff as object)).toEqual(['deleted_at']);
    await expectAppError(
      as((ctx) => repo.restore(ctx, row.id, 3)),
      'INVALID_STATE',
    );
  });

  it('the unique value is free again after delete; restoring the old row then clashes', async () => {
    const old = await as((ctx) => repo.insert(ctx, { code: 'D-2', name: 'Old' }));
    await as((ctx) => repo.softDelete(ctx, old.id, 1));
    await as((ctx) => repo.insert(ctx, { code: 'D-2', name: 'New' }));
    await expectAppError(
      as((ctx) => repo.restore(ctx, old.id, 2)),
      'DUPLICATE',
    );
  });
});

describe('scoping', () => {
  it('another tenant’s rows are invisible (RLS + explicit filter)', async () => {
    const row = await as((ctx) => repo.insert(ctx, { code: 'T-1', name: 'Tenant 1' }));
    expect(await as((ctx) => repo.findById(ctx, row.id), { tenantId: T2 })).toBeNull();
    await expectAppError(
      as((ctx) => repo.update(ctx, row.id, 1, { name: 'x' }), { tenantId: T2 }),
      'NOT_FOUND',
    );
  });

  it('company: the current company only; allCompanies spans the user’s companies', async () => {
    const a = await as((ctx) => repo.insert(ctx, { code: 'C-A', name: 'In A' }));
    const b = await as((ctx) => repo.insert(ctx, { code: 'C-B', name: 'In B' }), {
      companyId: CO_B,
    });
    const other = await as((ctx) => repo.insert(ctx, { code: 'C-X', name: 'Elsewhere' }), {
      companyId: newId(),
    });
    const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id).sort();
    expect(ids(await as((ctx) => repo.list(ctx)))).toEqual([a.id]);
    expect(await as((ctx) => repo.findById(ctx, b.id))).toBeNull();
    expect(ids(await as((ctx) => repo.list(ctx), { allCompanies: true }))).toEqual(
      [a.id, b.id].sort(),
    );
    expect(ids(await as((ctx) => repo.list(ctx), { allCompanies: true, companyIds: [] }))).toEqual(
      [],
    );
    expect(other.id).toBeTruthy();
    await expectAppError(
      as((ctx) => repo.list(ctx), { companyId: null }),
      'BAD_REQUEST',
    );
  });

  it('allCompanies never consolidates fund books (P5b-01, accounting.md §1.1)', async () => {
    const fundId = newId();
    await owner.pool.query(
      `insert into tenants (id, code, name) values ($1, $2, 'Fund tenant') on conflict do nothing`,
      [T1, `t-${T1.slice(0, 8)}`],
    );
    await owner.pool.query(
      `insert into companies (id, tenant_id, code, name) values ($1, $2, $3, 'Parent') on conflict do nothing`,
      [CO_A, T1, `P-${CO_A.slice(0, 6)}`],
    );
    await owner.pool.query(
      `insert into companies (id, tenant_id, code, name, kind, parent_company_id)
       values ($1, $2, $3, 'Joint account', 'fund', $4)`,
      [fundId, T1, `F-${fundId.slice(0, 6)}`, CO_A],
    );
    const a = await as((ctx) => repo.insert(ctx, { code: 'F-A', name: 'Company row' }));
    const f = await as((ctx) => repo.insert(ctx, { code: 'F-F', name: 'Fund row' }), {
      companyId: fundId,
      companyIds: [CO_A, fundId],
    });
    const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id);
    // Working in the fund book shows its rows; the consolidated view leaves them out.
    expect(ids(await as((ctx) => repo.list(ctx), { companyId: fundId }))).toEqual([f.id]);
    expect(
      ids(await as((ctx) => repo.list(ctx), { allCompanies: true, companyIds: [CO_A, fundId] })),
    ).toEqual([a.id]);
  });

  it('row scope: "own" reaches only owned rows; "none" reaches nothing', async () => {
    const mine = await as((ctx) => repo.insert(ctx, { code: 'S-1', name: 'Alice’s' }));
    const theirs = await as((ctx) => repo.insert(ctx, { code: 'S-2', name: 'Bob’s' }), {
      userId: BOB,
    });
    const own: ScopePredicate = { kind: 'any', terms: [{ kind: 'own', userId: ALICE }] };
    const scoped = (patch = {}) => ({ scope: own, ...patch });
    expect((await as((ctx) => repo.list(ctx), scoped())).rows.map((r) => r.id)).toEqual([mine.id]);
    // Outside the scope it doesn't exist: 404, not 403.
    await expectAppError(
      as((ctx) => repo.update(ctx, theirs.id, 1, { name: 'x' }), scoped()),
      'NOT_FOUND',
    );
    await expectAppError(
      as((ctx) => repo.softDelete(ctx, theirs.id, 1), scoped()),
      'NOT_FOUND',
    );
    expect(
      (await as((ctx) => repo.update(ctx, mine.id, 1, { name: 'ok' }), scoped())).version,
    ).toBe(2);
    expect((await as((ctx) => repo.list(ctx), { scope: { kind: 'none' } })).total).toBe(0);
  });
});

describe('list', () => {
  it('filters, orders, pages and counts', async () => {
    for (const n of [3, 1, 2]) {
      await as((ctx) => repo.insert(ctx, { code: `L-${n}`, name: `Item ${n}` }));
    }
    const page = await as((ctx) =>
      repo.list(ctx, { orderBy: asc(items.code), limit: 2, offset: 1 }),
    );
    expect(page.total).toBe(3);
    expect(page.rows.map((r) => r.code)).toEqual(['L-2', 'L-3']);
    const filtered = await as((ctx) => repo.list(ctx, { where: eq(items.code, 'L-1') }));
    expect(filtered).toMatchObject({ total: 1, rows: [{ code: 'L-1' }] });
  });
});

describe('transactions', () => {
  it('a later error in the same transaction rolls back the row and its audit', async () => {
    let id = '';
    await expect(
      as(async (ctx) => {
        id = (await repo.insert(ctx, { code: 'R-1', name: 'Rolled back' })).id;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await as((ctx) => repo.findById(ctx, id, { includeDeleted: true }))).toBeNull();
    expect(await auditRows(id)).toEqual([]);
  });
});

describe('custom fields', () => {
  it('rejects bad keys, non-JSON values and oversize data', async () => {
    for (const cf of [{ 'Bad-Key': 1 }, { ok: Number.NaN }, { big: 'x'.repeat(70_000) }, []]) {
      await expectAppError(
        as((ctx) => repo.insert(ctx, { code: newId(), name: 'cf', cf: cf as never })),
        'VALIDATION_FAILED',
      );
    }
  });

  it('pure helpers: merge patch, diff, checks', () => {
    expect(mergeCf({ a: 1, b: 2 }, { b: null, c: 3 })).toEqual({ a: 1, c: 3 });
    expect(checkCf({ zone_1: 'x' })).toEqual({ zone_1: 'x' });
    expect(
      auditDiff(
        { name: 'a', version: 1, updated_at: 'x', cf: { z: 1 } },
        { name: 'a', version: 2, updated_at: 'y', cf: { z: 2, n: true } },
      ),
    ).toEqual({ 'cf.z': { from: 1, to: 2 }, 'cf.n': { from: null, to: true } });
  });
});
