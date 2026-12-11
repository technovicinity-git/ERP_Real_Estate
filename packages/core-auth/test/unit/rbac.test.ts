// AC (P1-04): every scope, deny-override, limits, per-company roles, field stripping for API /
// export / report / print, plus time windows, conditions (fail closed), delegation, super admin.
import { AppError } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  applyFieldAccess,
  assertCan,
  assertWritable,
  can,
  canTransition,
  type CatalogView,
  compileEffective,
  type CompileInput,
  fieldAccess,
  maskValue,
  permissionKeys,
  type RoleInput,
  scopeFilter,
} from '../../src/rbac.js';

const ME = 'user-me';
const CO_A = 'company-a';
const CO_B = 'company-b';
const NOW = new Date('2026-12-03T06:00:00Z'); // 12:00 in Dhaka, Thursday

const catalog: CatalogView = {
  entries: [
    're.unit.read',
    're.unit.block',
    're.booking.create',
    're.booking.approve',
    're.sale.read',
    're.collection.cancel',
    'acc.voucher.post',
    'acc.voucher.create',
    'wf.re.booking.approval.approve',
    'menu.re.units',
    'customer.party.read',
    'gh.portal.account.read',
  ]
    .map((key) => ({ key, vendorLocked: false }))
    .concat([{ key: 'system.package.apply', vendorLocked: true }]),
};

function role(id: string, permissions: RoleInput['permissions'], patch: Partial<RoleInput> = {}) {
  return {
    roleId: id,
    roleKey: id,
    isSuperAdmin: false,
    active: true,
    companyId: null,
    permissions,
    fieldAccess: [],
    ...patch,
  } satisfies RoleInput;
}

function compile(patch: Partial<CompileInput> = {}) {
  return compileEffective({ userId: ME, companyId: CO_A, catalog, roles: [], now: NOW, ...patch });
}

describe('scopes (every scope)', () => {
  const eff = (
    scope: RoleInput['permissions'][number]['scope'],
    extra: Partial<CompileInput> = {},
  ) => compile({ roles: [role('r', [{ key: 're.sale.read', scope }])], ...extra });

  it('own → my rows', () => {
    expect(scopeFilter(eff('own'), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'own', userId: ME }],
    });
  });

  it('team → me and my subordinates (I am always included)', () => {
    expect(scopeFilter(eff('team', { teamUserIds: ['u2', 'u3'] }), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'team', userIds: [ME, 'u2', 'u3'] }],
    });
  });

  it('branch → my branches in this company; null branches = the whole company', () => {
    expect(scopeFilter(eff('branch', { branchIds: ['b1', 'b2'] }), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'branch', branchIds: ['b1', 'b2'] }],
    });
    expect(scopeFilter(eff('branch', { branchIds: null }), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'company', companyId: CO_A }],
    });
    expect(scopeFilter(eff('branch', { branchIds: [] }), 're.sale.read')).toEqual({ kind: 'none' });
  });

  it('project → my assigned projects (none assigned → no rows)', () => {
    expect(scopeFilter(eff('project', { projectIds: ['p1'] }), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'project', projectIds: ['p1'] }],
    });
    expect(scopeFilter(eff('project'), 're.sale.read')).toEqual({ kind: 'none' });
  });

  it('company → the current company', () => {
    expect(scopeFilter(eff('company'), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'company', companyId: CO_A }],
    });
  });

  it('all → no row filter (RLS and company access still apply)', () => {
    expect(scopeFilter(eff('all'), 're.sale.read')).toEqual({ kind: 'all' });
  });

  it('self → the member’s own party; no party → no rows', () => {
    const portal = (partyId: string | null) =>
      compile({
        partyId,
        roles: [role('member', [{ key: 'gh.portal.account.read', scope: 'self' }])],
      });
    expect(scopeFilter(portal('party-9'), 'gh.portal.account.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'self', partyId: 'party-9' }],
    });
    expect(scopeFilter(portal(null), 'gh.portal.account.read')).toEqual({ kind: 'none' });
  });

  it('not granted → none', () => {
    expect(scopeFilter(compile(), 're.sale.read')).toEqual({ kind: 'none' });
  });

  it('widest scope wins across roles; narrow scopes of different kinds combine with OR', () => {
    const two = (a: 'own' | 'team' | 'project' | 'company' | 'all', b: typeof a) =>
      compile({
        teamUserIds: ['u2'],
        projectIds: ['p1'],
        roles: [
          role('r1', [{ key: 're.sale.read', scope: a }]),
          role('r2', [{ key: 're.sale.read', scope: b }]),
        ],
      });
    expect(scopeFilter(two('own', 'all'), 're.sale.read')).toEqual({ kind: 'all' });
    expect(scopeFilter(two('project', 'company'), 're.sale.read').kind).toBe('any');
    expect(scopeFilter(two('project', 'company'), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'company', companyId: CO_A }],
    });
    expect(scopeFilter(two('own', 'team'), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'team', userIds: [ME, 'u2'] }],
    });
    expect(scopeFilter(two('own', 'project'), 're.sale.read')).toEqual({
      kind: 'any',
      terms: [
        { kind: 'own', userId: ME },
        { kind: 'project', projectIds: ['p1'] },
      ],
    });
  });
});

describe('deny overrides win', () => {
  it('a deny override removes the key, whatever the roles and allow overrides say', () => {
    const eff = compile({
      roles: [role('r', [{ key: 're.unit.block', scope: 'company' }])],
      overrides: [
        { id: 'o1', key: 're.unit.block', effect: 'allow', scope: 'all' },
        { id: 'o2', key: 're.unit.block', effect: 'deny' },
      ],
    });
    expect(can(eff, 're.unit.block')).toEqual({ allowed: false, reason: 'not_granted' });
    expect(permissionKeys(eff)).not.toContain('re.unit.block');
    expect(scopeFilter(eff, 're.unit.block')).toEqual({ kind: 'none' });
  });

  it('a deny override beats super admin too', () => {
    const eff = compile({
      roles: [role('sa', [], { isSuperAdmin: true })],
      overrides: [{ id: 'o', key: 'acc.voucher.post', effect: 'deny' }],
    });
    expect(can(eff, 'acc.voucher.post').allowed).toBe(false);
    expect(can(eff, 'acc.voucher.create').allowed).toBe(true);
  });

  it('an allow override grants without a role; expired overrides are ignored', () => {
    const eff = compile({
      overrides: [
        { id: 'o1', key: 're.unit.read', effect: 'allow' },
        {
          id: 'o2',
          key: 're.unit.block',
          effect: 'allow',
          expiresAt: new Date(NOW.getTime() - 1),
        },
        { id: 'o3', key: 're.sale.read', effect: 'deny', expiresAt: new Date(NOW.getTime() - 1) },
      ],
      roles: [role('r', [{ key: 're.sale.read', scope: 'own' }])],
    });
    expect(can(eff, 're.unit.read')).toMatchObject({
      allowed: true,
      grant: { scope: 'company', source: { kind: 'override', overrideId: 'o1' } },
    });
    expect(can(eff, 're.unit.block').allowed).toBe(false);
    expect(can(eff, 're.sale.read').allowed).toBe(true); // the expired deny no longer applies
  });
});

describe('amount limits', () => {
  const eff = compile({
    roles: [
      role('officer', [{ key: 're.booking.approve', scope: 'company', amountLimit: '200000.00' }]),
      role('manager', [{ key: 're.booking.approve', scope: 'company', amountLimit: '1000000.00' }]),
    ],
  });

  it('the highest limit among roles applies; the limit itself is allowed (≤)', () => {
    expect(can(eff, 're.booking.approve', { amount: '1000000.00' })).toMatchObject({
      allowed: true,
      grant: { source: { roleKey: 'manager' } },
    });
    expect(can(eff, 're.booking.approve', { amount: '150000' })).toMatchObject({ allowed: true });
    expect(can(eff, 're.booking.approve', { amount: '1000000.01' })).toEqual({
      allowed: false,
      reason: 'limit',
    });
  });

  it('compares exactly as decimals (no float rounding)', () => {
    const tight = compile({
      roles: [role('r', [{ key: 'acc.voucher.post', scope: 'company', amountLimit: '0.30' }])],
    });
    expect(can(tight, 'acc.voucher.post', { amount: '0.1' }).allowed).toBe(true);
    // 0.1 + 0.2 in floats is 0.30000000000000004 — as a decimal string it's exactly 0.3.
    expect(can(tight, 'acc.voucher.post', { amount: '0.30' }).allowed).toBe(true);
    expect(can(tight, 'acc.voucher.post', { amount: '0.300001' }).allowed).toBe(false);
  });

  it('a limited grant without an amount fails closed, unless limits are explicitly ignored', () => {
    expect(can(eff, 're.booking.approve')).toEqual({ allowed: false, reason: 'limit' });
    expect(can(eff, 're.booking.approve', { ignoreLimits: true }).allowed).toBe(true);
  });

  it('an unlimited grant beats limited ones', () => {
    const mixed = compile({
      roles: [
        role('a', [{ key: 'acc.voucher.post', scope: 'company', amountLimit: '100' }]),
        role('b', [{ key: 'acc.voucher.post', scope: 'company' }]),
      ],
    });
    expect(can(mixed, 'acc.voucher.post', { amount: '999999999' }).allowed).toBe(true);
  });
});

describe('per-company roles', () => {
  const roles = [
    role('accountant', [{ key: 'acc.voucher.post', scope: 'company' }], { companyId: CO_A }),
    role('viewer', [{ key: 're.unit.read', scope: 'company' }], { companyId: CO_B }),
    role('everywhere', [{ key: 'menu.re.units', scope: 'all' }], { companyId: null }),
  ];

  it('a role assigned in company A applies in A only; a role with no company applies everywhere', () => {
    const inA = compile({ roles, companyId: CO_A });
    const inB = compile({ roles, companyId: CO_B });
    expect(permissionKeys(inA)).toEqual(['acc.voucher.post', 'menu.re.units']);
    expect(permissionKeys(inB)).toEqual(['menu.re.units', 're.unit.read']);
    expect(scopeFilter(inB, 're.unit.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'company', companyId: CO_B }],
    });
  });

  it('inactive roles grant nothing', () => {
    const eff = compile({
      roles: [role('old', [{ key: 're.unit.read', scope: 'all' }], { active: false })],
    });
    expect(permissionKeys(eff)).toEqual([]);
  });
});

describe('super admin, vendor-locked and unknown keys', () => {
  it('super admin holds every catalog key at scope all — except vendor-locked ones', () => {
    const eff = compile({ roles: [role('sa', [], { isSuperAdmin: true })] });
    expect(eff.isSuperAdmin).toBe(true);
    expect(permissionKeys(eff)).toHaveLength(catalog.entries.length - 1);
    expect(permissionKeys(eff)).not.toContain('system.package.apply');
    expect(scopeFilter(eff, 're.sale.read')).toEqual({ kind: 'all' });
    expect(can(eff, 'acc.voucher.post', { amount: '999999999999' }).allowed).toBe(true);
  });

  it('a super admin role assigned in another company is not super admin here', () => {
    const eff = compile({ roles: [role('sa', [], { isSuperAdmin: true, companyId: CO_B })] });
    expect(eff.isSuperAdmin).toBe(false);
    expect(permissionKeys(eff)).toEqual([]);
  });

  it('vendor-locked and keys not in the catalog (deselected features) are never granted', () => {
    const eff = compile({
      roles: [
        role('r', [
          { key: 'system.package.apply', scope: 'all' },
          { key: 'hr.payroll.run', scope: 'all' },
          { key: 're.unit.read', scope: 'all' },
        ]),
      ],
      overrides: [{ id: 'o', key: 'system.package.apply', effect: 'allow' }],
    });
    expect(permissionKeys(eff)).toEqual(['re.unit.read']);
  });
});

describe('time windows', () => {
  const windowed = (timeWindow: NonNullable<RoleInput['permissions'][number]['timeWindow']>) =>
    compile({ roles: [role('r', [{ key: 'acc.voucher.create', scope: 'company', timeWindow }])] });
  const at = (iso: string) => new Date(iso);

  it('hours are checked in Asia/Dhaka (UTC+6), end exclusive, and may wrap midnight', () => {
    const office = windowed({ hours: { from: '09:00', to: '20:00' } });
    expect(can(office, 'acc.voucher.create', { at: at('2026-12-03T03:00:00Z') }).allowed).toBe(
      true,
    ); // 09:00
    expect(can(office, 'acc.voucher.create', { at: at('2026-12-03T02:59:00Z') })).toEqual({
      allowed: false,
      reason: 'time_window',
    }); // 08:59
    expect(can(office, 'acc.voucher.create', { at: at('2026-12-03T14:00:00Z') }).allowed).toBe(
      false,
    ); // 20:00
    const night = windowed({ hours: { from: '22:00', to: '06:00' } });
    expect(can(night, 'acc.voucher.create', { at: at('2026-12-03T18:30:00Z') }).allowed).toBe(true); // 00:30
    expect(can(night, 'acc.voucher.create', { at: at('2026-12-03T06:00:00Z') }).allowed).toBe(
      false,
    ); // 12:00
  });

  it('weekdays are the local day (Friday in Dhaka while still Thursday in UTC)', () => {
    const weekdaysOnly = windowed({ weekdays: [0, 1, 2, 3, 4] }); // Sun–Thu
    expect(
      can(weekdaysOnly, 'acc.voucher.create', { at: at('2026-12-03T17:00:00Z') }).allowed,
    ).toBe(true); // Thu 23:00
    expect(
      can(weekdaysOnly, 'acc.voucher.create', { at: at('2026-12-03T18:30:00Z') }).allowed,
    ).toBe(false); // Fri 00:30
  });

  it('back-dating: at most N days before today; the document date is required', () => {
    const backdate = windowed({ maxBackdateDays: 3 });
    const options = { at: NOW };
    expect(
      can(backdate, 'acc.voucher.create', { ...options, documentDate: '2026-11-30' }).allowed,
    ).toBe(true);
    expect(
      can(backdate, 'acc.voucher.create', { ...options, documentDate: '2026-11-29' }).allowed,
    ).toBe(false);
    expect(
      can(backdate, 'acc.voucher.create', { ...options, documentDate: '2026-12-10' }).allowed,
    ).toBe(true);
    expect(can(backdate, 'acc.voucher.create', options)).toEqual({
      allowed: false,
      reason: 'time_window',
    });
  });
});

describe('conditions (JSONLogic, evaluator from P2-02)', () => {
  const eff = compile({
    roles: [
      role('r', [
        {
          key: 're.booking.create',
          scope: 'own',
          conditions: { '==': [{ var: 'record.status' }, 'draft'] },
        },
      ]),
    ],
  });
  const stub = (_c: unknown, data: { record?: Record<string, unknown> }) =>
    data.record?.['status'] === 'draft';

  it('without an evaluator a conditional grant never passes (fail closed)', () => {
    expect(can(eff, 're.booking.create', { record: { status: 'draft' } })).toEqual({
      allowed: false,
      reason: 'condition',
    });
  });

  it('with an evaluator the condition decides', () => {
    expect(
      can(eff, 're.booking.create', { record: { status: 'draft' }, evaluator: stub }).allowed,
    ).toBe(true);
    expect(
      can(eff, 're.booking.create', { record: { status: 'approved' }, evaluator: stub }),
    ).toEqual({ allowed: false, reason: 'condition' });
  });

  it('an unconditional grant from another role still passes', () => {
    const both = compile({
      roles: [
        role('a', [{ key: 're.booking.create', scope: 'own', conditions: { '==': [1, 2] } }]),
        role('b', [{ key: 're.booking.create', scope: 'own' }]),
      ],
    });
    expect(can(both, 're.booking.create').allowed).toBe(true);
  });
});

describe('delegation', () => {
  const managerRoles = [
    role('manager', [
      { key: 're.booking.approve', scope: 'company', amountLimit: '500000' },
      { key: 'wf.re.booking.approval.approve', scope: 'company' },
      { key: 're.unit.block', scope: 'company' },
    ]),
  ];

  it('roles delegation applies only from start to end date (inclusive, Dhaka dates)', () => {
    const delegated = (startsOn: string, endsOn: string) =>
      compile({
        delegations: [
          { id: 'd', fromUserId: 'boss', kind: 'roles', startsOn, endsOn, roles: managerRoles },
        ],
      });
    expect(permissionKeys(delegated('2026-12-01', '2026-12-03'))).toContain('re.unit.block');
    expect(permissionKeys(delegated('2026-12-04', '2026-12-10'))).toEqual([]);
    expect(permissionKeys(delegated('2026-11-01', '2026-12-02'))).toEqual([]);
    expect(can(delegated('2026-12-03', '2026-12-03'), 're.unit.block')).toMatchObject({
      allowed: true,
      grant: { source: { kind: 'delegation', fromUserId: 'boss' } },
    });
  });

  it('approvals delegation passes on approve and workflow permissions only', () => {
    const eff = compile({
      delegations: [
        {
          id: 'd',
          fromUserId: 'boss',
          kind: 'approvals',
          startsOn: '2026-12-01',
          endsOn: '2026-12-31',
          roles: managerRoles,
        },
      ],
    });
    expect(permissionKeys(eff)).toEqual(['re.booking.approve', 'wf.re.booking.approval.approve']);
    expect(can(eff, 're.booking.approve', { amount: '600000' }).allowed).toBe(false); // limit kept
  });
});

describe('workflow transitions', () => {
  it('canTransition checks wf.<workflow>.<transition>', () => {
    const eff = compile({
      roles: [role('r', [{ key: 'wf.re.booking.approval.approve', scope: 'company' }])],
    });
    expect(canTransition(eff, 're.booking.approval', 'approve').allowed).toBe(true);
    expect(canTransition(eff, 're.booking.approval', 'reject').allowed).toBe(false);
  });

  it('assertCan throws FORBIDDEN', () => {
    expect(() => assertCan(compile(), 're.unit.read')).toThrow(AppError);
    try {
      assertCan(compile(), 're.unit.read');
    } catch (error) {
      expect((error as AppError).code).toBe('FORBIDDEN');
    }
  });
});

describe('field access and stripping', () => {
  const sales = role('sales', [{ key: 'customer.party.read', scope: 'company' }], {
    fieldAccess: [
      { entity: 'customer.party', field: 'nid', access: 'mask' },
      { entity: 'customer.party', field: 'phone', access: 'mask' },
      { entity: 'customer.party', field: 'credit_limit', access: 'hidden' },
      { entity: 'customer.party', field: 'name', access: 'read' },
      { entity: 'customer.party', field: 'cf.facebook', access: 'hidden' },
    ],
  });
  const accounts = role('accounts', [{ key: 'customer.party.read', scope: 'company' }], {
    fieldAccess: [{ entity: 'customer.party', field: 'credit_limit', access: 'read' }],
  });
  const row = {
    id: 'p1',
    name: 'Rahim Uddin',
    nid: '1990123456789',
    phone: '01712345678',
    credit_limit: '500000.00',
    cf: { facebook: 'rahim.u', facing: 'south' },
  };

  it('hidden fields are removed and masked fields keep the last 4 characters', () => {
    const access = fieldAccess(compile({ roles: [sales] }), 'customer.party');
    expect(applyFieldAccess([row], access)).toEqual([
      {
        id: 'p1',
        name: 'Rahim Uddin',
        nid: '*********6789',
        phone: '*******5678',
        cf: { facing: 'south' },
      },
    ]);
  });

  it('the same stripping applies to every outlet: API, export, report and print', () => {
    const access = fieldAccess(compile({ roles: [sales] }), 'customer.party');
    // One function serves all four (09 §2.4): an export/report/print path can't be looser.
    const outlets = {
      api: (rows: (typeof row)[]) => applyFieldAccess(rows, access),
      export: (rows: (typeof row)[]) => applyFieldAccess(rows, access),
      report: (rows: (typeof row)[]) => applyFieldAccess(rows, access),
      print: (rows: (typeof row)[]) => applyFieldAccess(rows, access),
    };
    const results = Object.values(outlets).map((fn) => fn([row, { ...row, id: 'p2' }]));
    for (const result of results) {
      expect(result).toEqual(results[0]);
      expect(JSON.stringify(result)).not.toContain('500000');
      expect(JSON.stringify(result)).not.toContain('01712345678');
      expect(JSON.stringify(result)).not.toContain('rahim.u');
    }
  });

  it('the most permissive role wins per field; a role without a rule leaves the field editable', () => {
    const access = fieldAccess(compile({ roles: [sales, accounts] }), 'customer.party');
    expect(access.fields).toEqual({
      nid: 'edit',
      phone: 'edit',
      credit_limit: 'read',
      name: 'edit',
      'cf.facebook': 'edit',
    });
  });

  it('roles that grant nothing on the entity do not loosen it', () => {
    const other = role('other', [{ key: 're.unit.read', scope: 'all' }]);
    const access = fieldAccess(compile({ roles: [sales, other] }), 'customer.party');
    expect(access.fields['credit_limit']).toBe('hidden');
  });

  it('an entity no role touches is fully hidden; super admin sees and edits everything', () => {
    expect(
      applyFieldAccess([row], fieldAccess(compile({ roles: [sales] }), 'hr.employee')),
    ).toEqual([{}]);
    const sa = fieldAccess(
      compile({ roles: [role('sa', [], { isSuperAdmin: true })] }),
      'customer.party',
    );
    expect(applyFieldAccess([row], sa)).toEqual([row]);
  });

  it('writes to fields that are not editable raise FIELD_FORBIDDEN with every field listed', () => {
    const access = fieldAccess(compile({ roles: [sales] }), 'customer.party');
    expect(() => assertWritable({ email: 'a@b.test' }, access)).not.toThrow();
    try {
      assertWritable({ name: 'X', credit_limit: '1', cf: { facebook: 'y', facing: 'n' } }, access);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('FIELD_FORBIDDEN');
      expect((error as AppError).details?.map((d) => d.path)).toEqual([
        'name',
        'credit_limit',
        'cf.facebook',
      ]);
    }
  });

  it('masking: short values are fully hidden; null stays null; objects never leak', () => {
    expect(maskValue('123')).toBe('*****');
    expect(maskValue(null)).toBeNull();
    expect(maskValue({ a: 1 })).toBe('*****');
    expect(maskValue(1712345678)).toBe('******5678');
  });
});

describe('compiled permissions are plain JSON (cacheable)', () => {
  it('round-trips through JSON unchanged', () => {
    const eff = compile({
      roles: [
        role('r', [
          {
            key: 're.unit.read',
            scope: 'company',
            amountLimit: '10',
            timeWindow: { weekdays: [1] },
          },
        ]),
      ],
    });
    expect(JSON.parse(JSON.stringify(eff))).toEqual(eff);
  });
});
