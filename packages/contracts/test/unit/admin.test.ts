// Access Control & user administration contracts (07 §4.6, P1-04b).
import { describe, expect, it } from 'vitest';

import {
  AdminUserDetailSchema,
  AssignRoleRequestSchema,
  CreateRoleRequestSchema,
  CreateSodRuleRequestSchema,
  CreateUserRequestSchema,
  EffectivePermissionsResponseSchema,
  RbacWriteResponseSchema,
  RoleKeySchema,
  SetOverrideRequestSchema,
  SetRolePermissionsRequestSchema,
  SetUserCompaniesRequestSchema,
  UpdateUserRequestSchema,
  UsersListQuerySchema,
  UsersListResponseSchema,
} from '../../src/admin.js';

const A = '0190f5a2-0000-7000-8000-000000000001';
const B = '0190f5a2-0000-7000-8000-000000000002';

describe('roles', () => {
  it('role keys: lower case, letters/digits/_, starting with a letter', () => {
    expect(RoleKeySchema.parse(' sales_viewer ')).toBe('sales_viewer');
    for (const bad of ['Sales', '1role', 'x', 'has space', 'a'.repeat(65)]) {
      expect(RoleKeySchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(CreateRoleRequestSchema.parse({ key: 'viewer', name: { en: 'Viewer' } })).toEqual({
      key: 'viewer',
      name: { en: 'Viewer' },
    });
  });

  it('grants: scope enum, money limit with at most 2 decimals', () => {
    const ok = SetRolePermissionsRequestSchema.safeParse({
      grants: [{ key: 're.booking.approve', scope: 'project', amountLimit: '200000.00' }],
    });
    expect(ok.success).toBe(true);
    expect(
      SetRolePermissionsRequestSchema.safeParse({
        grants: [{ key: 're.booking.approve', scope: 'everywhere' }],
      }).success,
    ).toBe(false);
    expect(
      SetRolePermissionsRequestSchema.safeParse({
        grants: [{ key: 're.booking.approve', scope: 'company', amountLimit: '1.234' }],
      }).success,
    ).toBe(false);
  });

  it('write responses carry SoD warnings', () => {
    expect(
      RbacWriteResponseSchema.parse({
        warnings: [{ ruleId: A, name: { en: 'x' }, permissionA: 'a.b.c', permissionB: 'a.b.d' }],
      }).warnings,
    ).toHaveLength(1);
  });
});

describe('users', () => {
  const user = {
    username: ' Karim.Ahmed ',
    fullName: 'Karim Ahmed',
    email: 'Karim@Demo.test',
    password: 'Temp-pass-12345',
    companyIds: [A, B],
    defaultCompanyId: B,
  };

  it('create: username/e-mail normalised; default company must be one of the companies', () => {
    expect(CreateUserRequestSchema.parse(user)).toMatchObject({
      username: 'karim.ahmed',
      email: 'karim@demo.test',
      locale: 'en',
    });
    const wrong = CreateUserRequestSchema.safeParse({ ...user, companyIds: [A] });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0]?.path).toEqual(['defaultCompanyId']);
    expect(CreateUserRequestSchema.safeParse({ ...user, username: 'ab' }).success).toBe(false);
    expect(CreateUserRequestSchema.safeParse({ ...user, companyIds: [] }).success).toBe(false);
  });

  it('update and companies: exactly one default', () => {
    expect(UpdateUserRequestSchema.parse({ email: null, status: 'inactive' })).toEqual({
      email: null,
      status: 'inactive',
    });
    expect(UpdateUserRequestSchema.safeParse({ status: 'locked' }).success).toBe(false);
    expect(
      SetUserCompaniesRequestSchema.safeParse({
        companies: [
          { companyId: A, isDefault: true },
          { companyId: B, isDefault: false },
        ],
      }).success,
    ).toBe(true);
    const twoDefaults = SetUserCompaniesRequestSchema.safeParse({
      companies: [
        { companyId: A, isDefault: true },
        { companyId: B, isDefault: true },
      ],
    });
    expect(twoDefaults.success).toBe(false);
  });

  it('list: query coerced and defaulted; rows may lack hidden fields', () => {
    expect(UsersListQuerySchema.parse({ page: '2', q: ' sal ' })).toEqual({
      page: 2,
      pageSize: 50,
      q: 'sal',
    });
    const list = UsersListResponseSchema.parse({
      data: [{ id: A, username: 'salma', email: '*****test', locked: false, roles: [] }],
      meta: { page: 1, pageSize: 50, total: 1 },
      fields: { email: 'mask', phone: 'hidden' },
    });
    expect(list.data[0]).not.toHaveProperty('phone');
    expect(
      AdminUserDetailSchema.safeParse({
        ...list.data[0],
        mustChangePassword: false,
        lockedUntil: null,
        createdAt: '2026-12-03T06:00:00.000Z',
        companies: [{ companyId: A, isDefault: true, branchIds: null }],
        isSelf: false,
        fields: {},
        version: 1,
      }).success,
    ).toBe(true);
  });

  it('role assignment and overrides', () => {
    expect(AssignRoleRequestSchema.parse({ roleId: A, companyId: null })).toEqual({
      roleId: A,
      companyId: null,
    });
    expect(SetOverrideRequestSchema.safeParse({ effect: 'deny', reason: ' ' }).success).toBe(false);
    expect(
      SetOverrideRequestSchema.parse({
        effect: 'allow',
        scope: 'own',
        reason: 'Leave cover',
        expiresAt: '2026-12-31T17:59:59.000Z',
      }),
    ).toMatchObject({ scope: 'own' });
  });
});

describe('effective permissions and SoD', () => {
  it('each grant names its source', () => {
    const parsed = EffectivePermissionsResponseSchema.parse({
      companyId: A,
      isSuperAdmin: false,
      granted: [
        {
          key: 're.unit.read',
          label: { en: 'View units' },
          module: 'real_estate',
          risk: 'low',
          grants: [
            {
              scope: 'company',
              amountLimit: null,
              conditional: false,
              timeWindow: false,
              source: { kind: 'role', roleId: B, roleName: { en: 'Viewer' } },
            },
            {
              scope: 'own',
              amountLimit: null,
              conditional: false,
              timeWindow: false,
              source: { kind: 'delegation', fromUser: 'Karim', roleName: { en: 'Manager' } },
            },
          ],
        },
      ],
      denied: [{ key: 're.unit.block', label: { en: 'Block' }, reason: 'Audit', expiresAt: null }],
    });
    expect(parsed.granted[0]?.grants.map((g) => g.source.kind)).toEqual(['role', 'delegation']);
  });

  it('a rule needs two different permissions', () => {
    const base = { name: { en: 'x' }, permissionA: 'acc.voucher.create', mode: 'block' as const };
    expect(
      CreateSodRuleRequestSchema.safeParse({ ...base, permissionB: 'acc.voucher.approve' }).success,
    ).toBe(true);
    const same = CreateSodRuleRequestSchema.safeParse({
      ...base,
      permissionB: 'acc.voucher.create',
    });
    expect(same.success).toBe(false);
    expect(same.error?.issues[0]?.path).toEqual(['permissionB']);
  });
});
