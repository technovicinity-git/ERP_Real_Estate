// P1-04c pure models: condition builder ↔ JSONLogic, grant restrictions in the working copy,
// role comparison, restriction form → stored values, view-as minutes left.
import type { RoleDetail } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  conditionToRows,
  rowsProblem,
  rowsToCondition,
} from '../src/features/admin/condition-model';
import {
  changeCount,
  fromGrants,
  isRestricted,
  setRestrictions,
} from '../src/features/admin/matrix-model';
import { compareFields, compareGrants } from '../src/features/admin/roles/compare-model';
import { toRestrictions } from '../src/features/admin/roles/RestrictionsDialog';
import { minutesLeft } from '../src/features/shell/ViewAsBanner';

describe('condition builder', () => {
  it('rows → condition → rows round trip', () => {
    const rows = {
      match: 'any' as const,
      rules: [
        { field: 'status', op: '==' as const, value: 'draft' },
        { field: 'cf.zone', op: 'in' as const, value: 'north, south' },
      ],
    };
    const condition = rowsToCondition(rows);
    expect(condition).toEqual({
      or: [
        { '==': [{ var: 'record.status' }, 'draft'] },
        { in: [{ var: 'record.cf.zone' }, ['north', 'south']] },
      ],
    });
    expect(conditionToRows(condition)).toEqual({
      match: 'any',
      rules: [rows.rules[0], { field: 'cf.zone', op: 'in', value: 'north, south' }],
    });
  });

  it('one rule has no and/or; no rules is no condition', () => {
    const one = rowsToCondition({ match: 'all', rules: [{ field: 'a', op: '>', value: '5' }] });
    expect(one).toEqual({ '>': [{ var: 'record.a' }, '5'] });
    expect(conditionToRows(one)).toEqual({
      match: 'all',
      rules: [{ field: 'a', op: '>', value: '5' }],
    });
    expect(rowsToCondition({ match: 'all', rules: [] })).toBeNull();
    expect(conditionToRows(null)).toEqual({ match: 'all', rules: [] });
  });

  it.each([
    [{ '!': { '==': [{ var: 'record.a' }, 'x'] } }],
    [{ and: [{ or: [] }] }],
    [{ '==': [{ var: 'user.id' }, 'x'] }],
    [{ '==': ['x', { var: 'record.a' }] }],
    [{ in: [{ var: 'record.a' }, [1]] }],
    [{ '==': [{ var: 'record.a' }, true] }],
    ['x'],
  ])('can’t show %j as rows', (c) => {
    expect(conditionToRows(c)).toBeNull();
  });

  it('checks the built condition with the server’s rules', () => {
    expect(rowsProblem({ match: 'all', rules: [{ field: 'a', op: '==', value: 'x' }] })).toBeNull();
    expect(rowsProblem({ match: 'all', rules: [{ field: 'a', op: 'in', value: ' , ' }] })).toBe(
      '"in" needs a list of values',
    );
  });
});

describe('restrictions in the working copy', () => {
  const saved = fromGrants([{ key: 'k', scope: 'company', amountLimit: null }]);

  it('sets, counts as a change, and clears', () => {
    const tw = { hours: { from: '09:00', to: '18:00' } };
    const next = setRestrictions(saved, 'k', { timeWindow: tw, conditions: null });
    expect(isRestricted(next.get('k'))).toBe(true);
    expect(next.get('k')).toEqual({ scope: 'company', amountLimit: null, timeWindow: tw });
    expect(changeCount(saved, next)).toBe(1);
    const cleared = setRestrictions(next, 'k', { timeWindow: null, conditions: null });
    expect(isRestricted(cleared.get('k'))).toBe(false);
    expect(changeCount(saved, cleared)).toBe(0);
    expect(setRestrictions(saved, 'missing', { timeWindow: tw, conditions: null })).toBe(saved);
  });

  it('form values → stored restrictions', () => {
    const base = {
      useHours: true,
      from: '22:00',
      to: '06:00',
      weekdays: [4, 0],
      backdate: '3',
      match: 'all' as const,
      rules: [{ field: 'status', op: '==' as const, value: 'draft' }],
      keepComplex: false,
    };
    expect(toRestrictions(base, { scope: 'company', amountLimit: null })).toEqual({
      timeWindow: { hours: { from: '22:00', to: '06:00' }, weekdays: [0, 4], maxBackdateDays: 3 },
      conditions: { '==': [{ var: 'record.status' }, 'draft'] },
    });
    const none = {
      ...base,
      useHours: false,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      backdate: '',
      rules: [],
    };
    expect(toRestrictions(none, { scope: 'company', amountLimit: null })).toEqual({
      timeWindow: null,
      conditions: null,
    });
    const complex = { not: 'shown' };
    expect(
      toRestrictions(
        { ...none, keepComplex: true },
        { scope: 'company', amountLimit: null, conditions: complex },
      ).conditions,
    ).toBe(complex);
  });
});

const role = (patch: Partial<RoleDetail>): RoleDetail => ({
  id: '11111111-1111-4111-8111-111111111111',
  key: 'r',
  name: { en: 'R' },
  description: null,
  isSystem: false,
  isSuperAdmin: false,
  active: true,
  usersCount: 0,
  updatedAt: '2026-12-03T00:00:00.000Z',
  grants: [],
  fieldAccess: [],
  holders: [],
  ...patch,
});

describe('compare roles', () => {
  it('lists every key of either role, marking differences', () => {
    const a = role({
      grants: [
        { key: 'x.read', scope: 'company', amountLimit: null },
        { key: 'x.post', scope: 'company', amountLimit: '100.00' },
      ],
    });
    const b = role({
      grants: [
        { key: 'x.read', scope: 'company', amountLimit: null },
        { key: 'x.post', scope: 'company', amountLimit: '200.00' },
        { key: 'x.update', scope: 'own', amountLimit: null, timeWindow: { weekdays: [1] } },
      ],
    });
    expect(compareGrants(a, b).map((r) => [r.key, r.same])).toEqual([
      ['x.post', false],
      ['x.read', true],
      ['x.update', false],
    ]);
    expect(compareGrants(a, b)[2]).toMatchObject({
      a: null,
      b: { scope: 'own', amountLimit: null, restricted: true },
    });
  });

  it('fields: no rule means edit', () => {
    const a = role({ fieldAccess: [{ entity: 'e', field: 'f', access: 'edit' }] });
    const b = role({ fieldAccess: [{ entity: 'e', field: 'g', access: 'mask' }] });
    expect(compareFields(a, b)).toEqual([
      { entity: 'e', field: 'f', a: 'edit', b: null, same: true },
      { entity: 'e', field: 'g', a: null, b: 'mask', same: false },
    ]);
  });
});

describe('view-as minutes left', () => {
  it('rounds up and never goes below zero', () => {
    const now = Date.parse('2026-12-03T10:00:00Z');
    expect(minutesLeft('2026-12-03T10:29:01Z', now)).toBe(30);
    expect(minutesLeft('2026-12-03T10:00:30Z', now)).toBe(1);
    expect(minutesLeft('2026-12-03T09:59:00Z', now)).toBe(0);
  });
});
