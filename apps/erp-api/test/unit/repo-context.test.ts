// P1-05: a request's repository context — row scope from the permission's data scope, field
// write checks from the entity's field access, no scope for system work.
import { AppError } from '@nexus/contracts';
import { compileEffective, type RoleInput } from '@nexus/core-auth';
import type { Transaction } from '@nexus/db';
import { describe, expect, it } from 'vitest';

import { repoContext } from '../../src/repo-context.js';

const ME = '00000000-0000-7000-8000-000000000001';
const CO = '00000000-0000-7000-8000-0000000000c1';
const tx = {} as Transaction;
const ctx = {
  tenantId: '00000000-0000-7000-8000-0000000000aa',
  companyId: CO,
  companyIds: [CO],
  user: { id: ME, username: 'salma' },
  requestId: 'req-9',
};

function access(role: Partial<RoleInput>) {
  return compileEffective({
    userId: ME,
    companyId: CO,
    catalog: {
      entries: [
        { key: 're.unit.read', vendorLocked: false },
        { key: 're.unit.update', vendorLocked: false },
      ],
    },
    now: new Date('2026-12-03T06:00:00Z'),
    roles: [
      {
        roleId: 'r',
        roleKey: 'r',
        isSuperAdmin: false,
        active: true,
        companyId: null,
        permissions: [],
        fieldAccess: [],
        ...role,
      },
    ],
  });
}

describe('repoContext', () => {
  it('carries tenant, company, user and request id; system work has no scope', () => {
    const repo = repoContext(ctx, tx, null, {}, { ip: '203.0.113.1', userAgent: 'ua' });
    expect(repo).toEqual({
      tx,
      tenantId: ctx.tenantId,
      companyId: CO,
      companyIds: [CO],
      userId: ME,
      meta: { ip: '203.0.113.1', userAgent: 'ua', requestId: 'req-9' },
    });
  });

  it('row scope comes from the permission’s data scope', () => {
    const eff = access({ permissions: [{ key: 're.unit.read', scope: 'own' }] });
    expect(repoContext(ctx, tx, eff, { permission: 're.unit.read' }).scope).toEqual({
      kind: 'any',
      terms: [{ kind: 'own', userId: ME }],
    });
    expect(repoContext(ctx, tx, eff, { permission: 're.unit.update' }).scope).toEqual({
      kind: 'none',
    });
    expect(repoContext(ctx, tx, eff, { allCompanies: true }).allCompanies).toBe(true);
  });

  it('field write checks follow the entity’s field access, custom fields included', () => {
    const eff = access({
      permissions: [{ key: 're.unit.update', scope: 'company' }],
      fieldAccess: [
        { entity: 're.unit', field: 'price', access: 'read' },
        { entity: 're.unit', field: 'cf.zone', access: 'mask' },
      ],
    });
    const repo = repoContext(ctx, tx, eff, { permission: 're.unit.update', entity: 're.unit' });
    expect(() => repo.assertWritable?.({ name: 'x' })).not.toThrow();
    const error = (() => {
      try {
        repo.assertWritable?.({ price: '1.00', cf: { zone: 'n' } });
      } catch (e) {
        return e as AppError;
      }
      return null;
    })();
    expect(error?.code).toBe('FIELD_FORBIDDEN');
    expect(error?.details?.map((d) => d.path)).toEqual(['price', 'cf.zone']);
  });

  it('needs a tenant, and permissions when a permission or entity is named', () => {
    expect(() => repoContext({ ...ctx, tenantId: null }, tx, null)).toThrow(AppError);
    expect(() => repoContext(ctx, tx, null, { permission: 're.unit.read' })).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
  });
});
