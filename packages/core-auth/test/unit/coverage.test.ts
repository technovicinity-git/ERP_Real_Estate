// "View as user" coverage (09 §2.6 #8, P1-04c): an administrator may only view as someone whose
// access they hold themselves, so view-as never reveals more than the administrator can see.
import { describe, expect, it } from 'vitest';

import {
  type CatalogView,
  compileEffective,
  type CompileInput,
  isCoveredBy,
  type RoleInput,
} from '../../src/rbac.js';

const ADMIN = 'admin';
const SALMA = 'salma';
const NOW = new Date('2026-12-03T06:00:00Z');

const catalog: CatalogView = {
  entries: ['core.user.read', 'core.user.create', 'acc.voucher.post', 'menu.admin.users'].map(
    (key) => ({ key, vendorLocked: false }),
  ),
};

type Perm = RoleInput['permissions'][number];

function eff(
  userId: string,
  permissions: Perm[],
  patch: Partial<CompileInput> = {},
  roleExtra: Partial<RoleInput> = {},
) {
  return compileEffective({
    userId,
    companyId: 'co',
    catalog,
    now: NOW,
    roles: [
      {
        roleId: `${userId}-role`,
        roleKey: `${userId}-role`,
        isSuperAdmin: false,
        active: true,
        companyId: null,
        permissions,
        fieldAccess: [],
        ...roleExtra,
      },
    ],
    ...patch,
  });
}

const read = (scope: Perm['scope'], extra: Partial<Perm> = {}): Perm => ({
  key: 'core.user.read',
  scope,
  ...extra,
});

describe('isCoveredBy', () => {
  it('a super admin covers anyone', () => {
    const viewer = eff(ADMIN, [], {}, { isSuperAdmin: true });
    expect(isCoveredBy(eff(SALMA, [read('all')]), viewer)).toEqual({ covered: true, missing: [] });
  });

  it('nobody but a super admin covers a super admin', () => {
    const target = eff(SALMA, [], {}, { isSuperAdmin: true });
    const viewer = eff(ADMIN, [read('all')]);
    const result = isCoveredBy(target, viewer);
    expect(result.covered).toBe(false);
    expect(result.missing).toContain('super_admin');
    expect(result.missing).toContain('core.user.create');
  });

  it('a key the viewer lacks is missing', () => {
    const result = isCoveredBy(
      eff(SALMA, [read('company'), { key: 'menu.admin.users', scope: 'all' }]),
      eff(ADMIN, [read('company')]),
    );
    expect(result).toEqual({ covered: false, missing: ['menu.admin.users'] });
  });

  it.each([
    ['all', 'company', true],
    ['company', 'branch', true],
    ['company', 'project', true],
    ['company', 'own', true],
    ['company', 'all', false],
    ['own', 'own', false],
    ['team', 'company', false],
  ] as const)('viewer %s covers target %s → %s', (v, t, expected) => {
    expect(isCoveredBy(eff(SALMA, [read(t)]), eff(ADMIN, [read(v)])).covered).toBe(expected);
  });

  it('a manager’s team covers a subordinate’s own and team', () => {
    const viewer = eff(ADMIN, [read('team')], { teamUserIds: [SALMA, 'rafi'] });
    expect(isCoveredBy(eff(SALMA, [read('own')]), viewer).covered).toBe(true);
    expect(isCoveredBy(eff(SALMA, [read('team')], { teamUserIds: ['rafi'] }), viewer).covered).toBe(
      true,
    );
    expect(
      isCoveredBy(eff(SALMA, [read('team')], { teamUserIds: ['karim'] }), viewer).covered,
    ).toBe(false);
  });

  it('branch and project scopes compare their lists; a viewer on all branches covers any', () => {
    const t = eff(SALMA, [read('branch')], { branchIds: ['b1'] });
    expect(isCoveredBy(t, eff(ADMIN, [read('branch')], { branchIds: ['b1', 'b2'] })).covered).toBe(
      true,
    );
    expect(isCoveredBy(t, eff(ADMIN, [read('branch')], { branchIds: ['b2'] })).covered).toBe(false);
    expect(isCoveredBy(t, eff(ADMIN, [read('branch')], { branchIds: null })).covered).toBe(true);
    const all = eff(SALMA, [read('branch')], { branchIds: null });
    expect(isCoveredBy(all, eff(ADMIN, [read('branch')], { branchIds: ['b1'] })).covered).toBe(
      false,
    );
    const p = eff(SALMA, [read('project')], { projectIds: ['p1'] });
    expect(isCoveredBy(p, eff(ADMIN, [read('project')], { projectIds: ['p1'] })).covered).toBe(
      true,
    );
    expect(isCoveredBy(p, eff(ADMIN, [read('project')], { projectIds: [] })).covered).toBe(false);
  });

  it('limits: the viewer’s must be unlimited or at least as high', () => {
    const post = (amountLimit: string | null): Perm => ({
      key: 'acc.voucher.post',
      scope: 'company',
      amountLimit,
    });
    expect(isCoveredBy(eff(SALMA, [post('500.00')]), eff(ADMIN, [post(null)])).covered).toBe(true);
    expect(isCoveredBy(eff(SALMA, [post('500.00')]), eff(ADMIN, [post('500.00')])).covered).toBe(
      true,
    );
    expect(isCoveredBy(eff(SALMA, [post('500.01')]), eff(ADMIN, [post('500.00')])).covered).toBe(
      false,
    );
    expect(isCoveredBy(eff(SALMA, [post(null)]), eff(ADMIN, [post('500.00')])).covered).toBe(false);
  });

  it('a restriction only the viewer has narrows them; the same restriction is fine', () => {
    const tw = { hours: { from: '09:00', to: '18:00' } };
    const cond = { '==': [{ var: 'record.status' }, 'draft'] };
    expect(
      isCoveredBy(eff(SALMA, [read('company')]), eff(ADMIN, [read('company', { timeWindow: tw })]))
        .covered,
    ).toBe(false);
    expect(
      isCoveredBy(
        eff(SALMA, [read('company', { timeWindow: { hours: { to: '18:00', from: '09:00' } } })]),
        eff(ADMIN, [read('company', { timeWindow: tw })]),
      ).covered,
    ).toBe(true);
    expect(
      isCoveredBy(
        eff(SALMA, [read('company')]),
        eff(ADMIN, [read('company', { conditions: cond })]),
      ).covered,
    ).toBe(false);
    expect(
      isCoveredBy(eff(SALMA, [read('company', { timeWindow: tw })]), eff(ADMIN, [read('company')]))
        .covered,
    ).toBe(true);
  });

  it('field access must be at least as open', () => {
    const masked = {
      fieldAccess: [{ entity: 'core.user', field: 'email', access: 'mask' as const }],
    };
    const target = eff(SALMA, [read('company')]);
    const viewer = eff(ADMIN, [read('company')], {}, masked);
    expect(isCoveredBy(target, viewer)).toEqual({
      covered: false,
      missing: ['field:core.user.email'],
    });
    expect(
      isCoveredBy(eff(SALMA, [read('company')], {}, masked), eff(ADMIN, [read('company')])),
    ).toEqual({ covered: true, missing: [] });
  });

  it('fields of an entity granted only by an override are hidden: missing as a whole', () => {
    const target = eff(SALMA, [read('company')]);
    const viewer = compileEffective({
      userId: ADMIN,
      companyId: 'co',
      catalog,
      now: NOW,
      roles: [],
      overrides: [{ id: 'o1', key: 'core.user.read', effect: 'allow', scope: 'company' }],
    });
    expect(isCoveredBy(target, viewer).missing).toEqual(['field:core.user.*']);
  });
});
