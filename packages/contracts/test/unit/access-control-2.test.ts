// P1-04c contract shapes: grant restrictions (time window, JSONLogic-subset conditions), role
// files, import requests, delegations, data assignments, branch access.
import { describe, expect, it } from 'vitest';

import {
  CreateDelegationRequestSchema,
  ImportRoleRequestSchema,
  RbacWriteResponseSchema,
  RoleExportSchema,
  SetDataAssignmentsRequestSchema,
  SetUserCompaniesRequestSchema,
} from '../../src/admin.js';
import {
  CONDITION_MAX_DEPTH,
  CONDITION_MAX_NODES,
  conditionProblem,
  GrantConditionSchema,
  TimeWindowSchema,
} from '../../src/rbac.js';

const UUID = '11111111-1111-4111-8111-111111111111';
const UUID2 = '22222222-2222-4222-8222-222222222222';

describe('TimeWindowSchema', () => {
  it.each([
    [{ hours: { from: '09:00', to: '18:00' } }],
    [{ hours: { from: '22:00', to: '06:00' } }],
    [{ weekdays: [0, 1, 2, 3, 4] }],
    [{ maxBackdateDays: 0 }],
    [{ hours: { from: '00:00', to: '23:59' }, weekdays: [6], maxBackdateDays: 7 }],
  ])('accepts %j', (w) => {
    expect(TimeWindowSchema.safeParse(w).success).toBe(true);
  });

  it.each([
    [{}, 'Set hours, days or a back-date limit'],
    [{ hours: { from: '24:00', to: '06:00' } }, 'Use HH:MM (24 h)'],
    [{ hours: { from: '9:00', to: '18:00' } }, 'Use HH:MM (24 h)'],
    [{ hours: { from: '09:00', to: '09:00' } }, 'Choose two different times'],
    [{ weekdays: [] }, 'Choose at least one day'],
    [{ weekdays: [1, 1] }, 'A day is listed twice'],
    [{ weekdays: [7] }, undefined],
    [{ maxBackdateDays: -1 }, undefined],
    [{ maxBackdateDays: 1.5 }, undefined],
    [{ extra: true, maxBackdateDays: 1 }, undefined],
  ])('refuses %j', (w, message) => {
    const r = TimeWindowSchema.safeParse(w);
    expect(r.success).toBe(false);
    if (message) expect(r.error?.issues.map((i) => i.message)).toContain(message);
  });
});

describe('grant conditions (JSONLogic subset)', () => {
  const v = (f: string) => ({ var: `record.${f}` });

  it.each([
    [{ '==': [v('status'), 'draft'] }],
    [{ '!=': [v('status'), null] }],
    [{ '<=': [v('amount'), '200000.00'] }],
    [{ in: [v('status'), ['draft', 'pending']] }],
    [{ and: [{ '==': [v('a'), true] }, { or: [{ '>': [v('b'), '1'] }, { '<': [v('c'), '2'] }] }] }],
    [{ '!': { '==': [v('cf.zone'), 'north'] } }],
    [{ '!': [{ '>=': ['5', v('x')] }] }],
  ])('accepts %j', (c) => {
    expect(conditionProblem(c)).toBeNull();
    expect(GrantConditionSchema.safeParse(c).success).toBe(true);
  });

  it.each([
    ['x', 'Each part must be an object with one operator'],
    [{ '==': [v('a'), 'b'], '!=': [v('a'), 'c'] }, 'Each part must be an object with one operator'],
    [{ eval: ['1'] }, 'Unknown operator "eval"'],
    [{ and: [] }, '"and" needs a list of conditions'],
    [{ or: 'x' }, '"or" needs a list of conditions'],
    [{ '==': [v('a')] }, '"==" needs two values'],
    [{ '==': [{ var: 'user.id' }, 'x'] }, 'A field must be written as record.<field>'],
    [{ '==': [{ var: 'record.A' }, 'x'] }, 'A field must be written as record.<field>'],
    [{ '>': [v('a'), 5] }, 'Write numbers as text ("200000.00")'],
    [{ '==': [v('a'), { x: 1 }] }, 'A value must be a field, text, true/false or null'],
    [{ '==': [[1], 'x'] }, 'A value must be a field, text, true/false or null'],
    [{ in: [v('a'), []] }, '"in" needs a list of values'],
    [{ in: [v('a'), [{}]] }, '"in" needs a list of values'],
    [{ and: [{ eval: [] }] }, 'Unknown operator "eval"'],
    [{ '==': [5, v('a')] }, 'Write numbers as text ("200000.00")'],
  ])('refuses %j', (c, message) => {
    expect(conditionProblem(c)).toBe(message);
    const r = GrantConditionSchema.safeParse(c);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(message);
  });

  it('limits depth and size', () => {
    let deep: unknown = { '==': [v('a'), 'x'] };
    for (let i = 0; i < CONDITION_MAX_DEPTH; i++) deep = { '!': deep };
    expect(conditionProblem(deep)).toMatch(/nested at most/);
    const wide = {
      or: Array.from({ length: CONDITION_MAX_NODES }, () => ({ '==': [v('a'), 'x'] })),
    };
    expect(conditionProblem(wide)).toMatch(/at most 50 parts/);
    const longIn = { in: [v('a'), Array.from({ length: CONDITION_MAX_NODES }, (_, i) => `${i}`)] };
    expect(conditionProblem(longIn)).toMatch(/at most 50 parts/);
  });
});

const file = {
  format: 'nexus.role',
  version: 1,
  exportedAt: '2026-12-03T00:00:00.000Z',
  role: { key: 'sales_viewer', name: { en: 'Sales viewer' }, description: null },
  grants: [
    {
      key: 'core.user.read',
      scope: 'company',
      amountLimit: null,
      conditions: { '==': [{ var: 'record.status' }, 'active'] },
      timeWindow: { weekdays: [0, 1] },
    },
  ],
  fieldAccess: [{ entity: 'core.user', field: 'email', access: 'mask' }],
};

describe('role files', () => {
  it('parses an export and refuses other files', () => {
    expect(RoleExportSchema.parse(file).grants[0]?.timeWindow).toEqual({ weekdays: [0, 1] });
    expect(RoleExportSchema.safeParse({ ...file, format: 'other' }).success).toBe(false);
    expect(RoleExportSchema.safeParse({ ...file, version: 2 }).success).toBe(false);
    expect(
      RoleExportSchema.safeParse({
        ...file,
        grants: [{ key: 'core.user.read', scope: 'company', conditions: { eval: [] } }],
      }).success,
    ).toBe(false);
  });

  it('a replaced role keeps its key and name', () => {
    expect(ImportRoleRequestSchema.safeParse({ file, mode: 'create', key: 'copy_1' }).success).toBe(
      true,
    );
    expect(ImportRoleRequestSchema.safeParse({ file, mode: 'replace' }).success).toBe(true);
    const r = ImportRoleRequestSchema.safeParse({ file, mode: 'replace', key: 'other' });
    expect(r.error?.issues[0]?.path).toEqual(['key']);
  });

  it('a held write carries its pending reference', () => {
    expect(
      RbacWriteResponseSchema.parse({ warnings: [], pending: { id: UUID, highRiskKeys: ['a'] } })
        .pending,
    ).toEqual({ id: UUID, highRiskKeys: ['a'] });
  });
});

describe('delegations, assignments, branches', () => {
  const base = {
    fromUserId: UUID,
    toUserId: UUID2,
    kind: 'roles',
    roleIds: null,
    startsOn: '2026-12-01',
    endsOn: '2026-12-10',
    reason: 'Leave cover',
  };

  it('delegation: another person, end not before start', () => {
    expect(CreateDelegationRequestSchema.safeParse(base).success).toBe(true);
    expect(
      CreateDelegationRequestSchema.safeParse({ ...base, toUserId: UUID }).error?.issues[0]?.path,
    ).toEqual(['toUserId']);
    expect(
      CreateDelegationRequestSchema.safeParse({ ...base, endsOn: '2026-11-30' }).error?.issues[0]
        ?.path,
    ).toEqual(['endsOn']);
    expect(CreateDelegationRequestSchema.safeParse({ ...base, roleIds: [] }).success).toBe(false);
  });

  it('data assignments of one kind', () => {
    expect(
      SetDataAssignmentsRequestSchema.safeParse({ kind: 'project', refIds: [UUID] }).success,
    ).toBe(true);
    expect(SetDataAssignmentsRequestSchema.safeParse({ kind: 'branch', refIds: [] }).success).toBe(
      false,
    );
  });

  it('companies may carry branches (null or absent = all)', () => {
    for (const branchIds of [undefined, null, [UUID]]) {
      expect(
        SetUserCompaniesRequestSchema.safeParse({
          companies: [
            { companyId: UUID, isDefault: true, ...(branchIds !== undefined ? { branchIds } : {}) },
          ],
        }).success,
      ).toBe(true);
    }
    expect(
      SetUserCompaniesRequestSchema.safeParse({
        companies: [{ companyId: UUID, isDefault: true, branchIds: [] }],
      }).success,
    ).toBe(false);
  });
});
