import { AppError } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import { enforceSod, findSodConflicts, type SodRuleView } from '../../src/rbac/sod.js';

const rule = (
  id: string,
  a: string,
  b: string,
  mode: 'warn' | 'block',
  active = true,
): SodRuleView => ({
  id,
  name: { en: id },
  permissionA: a,
  permissionB: b,
  mode,
  active,
});

const rules = [
  rule('r1', 'acc.voucher.approve', 'acc.voucher.create', 'block'),
  rule('r2', 're.collection.cancel', 're.collection.create', 'warn'),
  rule('r3', 'core.role.assign', 'core.user.create', 'block', false),
];

describe('segregation of duties', () => {
  it('a conflict needs both permissions of an active rule', () => {
    expect(findSodConflicts(new Set(['acc.voucher.create']), rules)).toEqual({
      blocked: [],
      warned: [],
    });
    const both = findSodConflicts(
      new Set([
        'acc.voucher.create',
        'acc.voucher.approve',
        'core.role.assign',
        'core.user.create',
      ]),
      rules,
    );
    expect(both.blocked.map((r) => r.id)).toEqual(['r1']); // r3 is inactive
    expect(both.warned).toEqual([]);
  });

  it('block throws 422 BUSINESS_RULE sod_conflict naming the pair; warn returns warnings', () => {
    const blocked = findSodConflicts(new Set(['acc.voucher.create', 'acc.voucher.approve']), rules);
    try {
      enforceSod(blocked, 'grants');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(422);
      expect((error as AppError).rule).toBe('sod_conflict');
      expect((error as AppError).details?.[0]?.message).toBe(
        'r1: acc.voucher.approve + acc.voucher.create',
      );
    }
    const warned = findSodConflicts(
      new Set(['re.collection.create', 're.collection.cancel']),
      rules,
    );
    expect(enforceSod(warned, 'grants')).toEqual([
      {
        ruleId: 'r2',
        name: { en: 'r2' },
        permissionA: 're.collection.cancel',
        permissionB: 're.collection.create',
      },
    ]);
  });
});
