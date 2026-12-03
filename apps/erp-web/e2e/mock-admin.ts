// In-memory Access Control model for E2E (P1-04b). It answers /api/v1/admin/* with the real
// contract shapes and the same rules as erp-api — permissions from roles, row scope and field
// masking on the users list, SoD block/warn, last-Super-Admin and self-protection — so the
// browser flows are realistic. The real rules are tested in apps/erp-api/test/api/admin.test.ts.
import type {
  AdminCatalogResponse,
  AdminUserRow,
  FieldAccessLevel,
  FieldRule,
  MeResponse,
  RoleGrant,
} from '@nexus/contracts';
import type { Route } from '@playwright/test';

import { DEVELOPERS, meFixture, PROPERTIES } from '../test/fixtures/me';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const NOW = '2026-12-03T06:00:00.000Z';

const label = (en: string, bn: string) => ({ en, bn });
const perm = (
  key: string,
  en: string,
  bn: string,
  extra: Partial<{
    risk: 'low' | 'medium' | 'high';
    supportsLimit: boolean;
    supportsScope: boolean;
  }> = {},
) => ({
  key,
  action: key.slice(key.lastIndexOf('.') + 1),
  label: label(en, bn),
  risk: extra.risk ?? 'low',
  supportsScope: extra.supportsScope ?? true,
  supportsLimit: extra.supportsLimit ?? false,
  portal: false,
});

export const MOCK_CATALOG: AdminCatalogResponse = {
  modules: [
    {
      key: 'core_admin',
      label: label('Administration', 'প্রশাসন'),
      entities: [
        {
          key: 'core.user',
          label: label('users', 'ব্যবহারকারী'),
          permissions: [
            perm('core.user.read', 'View users', 'ব্যবহারকারী দেখা'),
            perm('core.user.create', 'Create users', 'ব্যবহারকারী তৈরি'),
            perm('core.user.update', 'Edit users', 'ব্যবহারকারী সম্পাদনা'),
          ],
        },
        {
          key: 'core.role',
          label: label('roles', 'রোল'),
          permissions: [
            perm('core.role.read', 'View roles', 'রোল দেখা'),
            perm('core.role.create', 'Create roles', 'রোল তৈরি'),
            perm('core.role.update', 'Edit roles', 'রোল সম্পাদনা'),
            perm('core.role.delete', 'Delete roles', 'রোল মুছে ফেলা', { risk: 'high' }),
            perm('core.role.assign', 'Assign roles to users', 'ব্যবহারকারীকে রোল দেওয়া', {
              risk: 'high',
            }),
          ],
        },
        {
          key: 'core.rbac',
          label: label('access control', 'অ্যাক্সেস নিয়ন্ত্রণ'),
          permissions: [
            perm('core.rbac.override', 'Grant or deny single permissions', 'একক অনুমতি', {
              risk: 'high',
            }),
            perm('core.rbac.sod', 'Manage segregation-of-duties rules', 'দায়িত্ব পৃথকীকরণ'),
          ],
        },
      ],
      resources: [
        perm('menu.home.dashboard', 'Menu: Dashboard', 'মেনু: ড্যাশবোর্ড', { supportsScope: false }),
        perm('menu.admin.users', 'Menu: Users', 'মেনু: ব্যবহারকারী', { supportsScope: false }),
        perm('menu.admin.roles', 'Menu: Roles & permissions', 'মেনু: রোল ও অনুমতি', {
          supportsScope: false,
        }),
        perm('menu.admin.sod', 'Menu: Separation of duties', 'মেনু: দায়িত্ব পৃথকীকরণ', {
          supportsScope: false,
        }),
      ],
    },
    {
      key: 'real_estate',
      label: label('Real estate', 'রিয়েল এস্টেট'),
      entities: [
        {
          key: 're.unit',
          label: label('units', 'ইউনিট'),
          permissions: [
            perm('re.unit.read', 'View units', 'ইউনিট দেখা'),
            perm('re.unit.export', 'Export units', 'ইউনিট এক্সপোর্ট', { risk: 'medium' }),
            perm('re.unit.block', 'Block and unblock units', 'ইউনিট ব্লক', { risk: 'medium' }),
          ],
        },
        {
          key: 're.booking',
          label: label('bookings', 'বুকিং'),
          permissions: [
            perm('re.booking.read', 'View bookings', 'বুকিং দেখা'),
            perm('re.booking.approve', 'Approve bookings', 'বুকিং অনুমোদন', {
              risk: 'medium',
              supportsLimit: true,
            }),
          ],
        },
      ],
      resources: [
        perm('menu.re.units', 'Menu: Units', 'মেনু: ইউনিট', { supportsScope: false }),
        perm('menu.re.bookings', 'Menu: Bookings', 'মেনু: বুকিং', { supportsScope: false }),
      ],
    },
  ],
  fieldEntities: [
    {
      key: 'core.user',
      label: label('User', 'ব্যবহারকারী'),
      fields: [
        { name: 'username', label: label('Username', 'ইউজারনেম'), sensitive: false },
        { name: 'full_name', label: label('Full name', 'পূর্ণ নাম'), sensitive: false },
        { name: 'email', label: label('E-mail', 'ই-মেইল'), sensitive: true },
        { name: 'phone', label: label('Phone', 'ফোন'), sensitive: true },
        { name: 'status', label: label('Status', 'অবস্থা'), sensitive: false },
        { name: 'last_login_at', label: label('Last sign-in', 'সর্বশেষ সাইন ইন'), sensitive: false },
      ],
    },
  ],
};

const ALL_KEYS = MOCK_CATALOG.modules.flatMap((m) => [
  ...m.entities.flatMap((e) => e.permissions.map((p) => p.key)),
  ...m.resources.map((r) => r.key),
]);
const USER_FIELDS = ['username', 'full_name', 'email', 'phone', 'status', 'last_login_at'];

interface MockUser {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  status: 'active' | 'inactive';
  companies: string[];
}
interface MockRole {
  id: string;
  key: string;
  name: { en: string; bn?: string };
  isSystem: boolean;
  isSuperAdmin: boolean;
  active: boolean;
  grants: RoleGrant[];
  fields: FieldRule[];
  updatedAt: string;
}
interface MockSod {
  id: string;
  name: { en: string; bn?: string };
  permissionA: string;
  permissionB: string;
  mode: 'warn' | 'block';
  active: boolean;
}

export const ADMIN_ID = uuid(0xa1);
export const SALMA_ID = '0190f5a2-0000-7000-8000-0000000000aa';
export const KARIM_ID = uuid(0xa3);

export class MockAdmin {
  private seq = 0x100;
  users: MockUser[] = [
    {
      id: ADMIN_ID,
      username: 'admin',
      fullName: 'System Administrator',
      email: 'admin@demo.test',
      phone: null,
      status: 'active',
      companies: [DEVELOPERS.id, PROPERTIES.id],
    },
    {
      id: SALMA_ID,
      username: 'salma',
      fullName: 'Salma Begum',
      email: 'salma@demo.test',
      phone: '01712345678',
      status: 'active',
      companies: [DEVELOPERS.id, PROPERTIES.id],
    },
    {
      id: KARIM_ID,
      username: 'karim',
      fullName: 'Karim Ahmed',
      email: 'karim@demo.test',
      phone: '01898765432',
      status: 'active',
      companies: [DEVELOPERS.id],
    },
  ];
  roles: MockRole[] = [
    {
      id: uuid(0xb1),
      key: 'super_admin',
      name: { en: 'Super Admin', bn: 'সুপার অ্যাডমিন' },
      isSystem: true,
      isSuperAdmin: true,
      active: true,
      grants: [],
      fields: [],
      updatedAt: NOW,
    },
    {
      id: uuid(0xb2),
      key: 'assigner',
      name: { en: 'Role assigner', bn: 'রোল প্রদানকারী' },
      isSystem: false,
      isSuperAdmin: false,
      active: true,
      grants: ['core.user.read', 'core.role.read', 'core.role.assign', 'menu.admin.users'].map(
        (key) => ({
          key,
          scope: key.startsWith('menu.') ? 'all' : 'company',
          amountLimit: null,
        }),
      ),
      fields: [],
      updatedAt: NOW,
    },
  ];
  /** userId → [roleId, companyId|null][] */
  assignments = new Map<string, [string, string | null][]>([
    [ADMIN_ID, [[uuid(0xb1), null]]],
    [KARIM_ID, [[uuid(0xb2), null]]],
  ]);
  sod: MockSod[] = [];
  /** Who the browser is signed in as (drives /auth/me and the users list's scope). */
  currentUserId = SALMA_ID;

  private id(): string {
    return uuid(this.seq++);
  }

  private rolesOf(userId: string): MockRole[] {
    return (this.assignments.get(userId) ?? [])
      .map(([roleId]) => this.roles.find((r) => r.id === roleId))
      .filter((r): r is MockRole => Boolean(r?.active));
  }

  isSuperAdmin(userId: string): boolean {
    return this.rolesOf(userId).some((r) => r.isSuperAdmin);
  }

  keysOf(userId: string, extraRole?: MockRole): Set<string> {
    if (this.isSuperAdmin(userId)) return new Set(ALL_KEYS);
    return new Set(
      [...this.rolesOf(userId), ...(extraRole ? [extraRole] : [])].flatMap((r) =>
        r.grants.map((g) => g.key),
      ),
    );
  }

  /** The /auth/me answer for a mock user. */
  meFor(userId: string): MeResponse {
    const user = this.users.find((u) => u.id === userId)!;
    const base = meFixture();
    return {
      ...base,
      user: {
        ...base.user,
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        email: user.email,
      },
      isSuperAdmin: this.isSuperAdmin(userId),
      roles: this.rolesOf(userId).map((r) => ({ key: r.key, name: r.name })),
      permissions: [...this.keysOf(userId)].sort(),
    };
  }

  findByUsername(username: string): MockUser | undefined {
    return this.users.find((u) => u.username === username.toLowerCase());
  }

  private fieldLevels(userId: string): Record<string, FieldAccessLevel> {
    if (this.isSuperAdmin(userId)) return Object.fromEntries(USER_FIELDS.map((f) => [f, 'edit']));
    const rank = { hidden: 0, mask: 1, read: 2, edit: 3 } as const;
    const roles = this.rolesOf(userId).filter((r) =>
      r.grants.some((g) => g.key.startsWith('core.user.')),
    );
    return Object.fromEntries(
      USER_FIELDS.map((f) => {
        if (!roles.length) return [f, 'hidden'];
        const levels = roles.map(
          (r) => r.fields.find((x) => x.entity === 'core.user' && x.field === f)?.access ?? 'edit',
        );
        return [f, levels.reduce((a, b) => (rank[a] >= rank[b] ? a : b))];
      }),
    );
  }

  private visible(u: MockUser, levels: Record<string, FieldAccessLevel>): AdminUserRow {
    const mask = (v: string | null) =>
      v === null
        ? null
        : `${'*'.repeat(Math.max(5, v.length - 4))}${v.length > 4 ? v.slice(-4) : ''}`;
    const show = <T>(field: string, value: T) =>
      levels[field] === 'hidden'
        ? {}
        : { [field]: levels[field] === 'mask' ? mask(value as string | null) : value };
    return {
      id: u.id,
      ...(show('username', u.username) as { username?: string }),
      ...(levels['full_name'] !== 'hidden' ? { fullName: u.fullName } : {}),
      ...(show('email', u.email) as { email?: string | null }),
      ...(show('phone', u.phone) as { phone?: string | null }),
      ...(levels['status'] !== 'hidden' ? { status: u.status } : {}),
      ...(levels['last_login_at'] !== 'hidden' ? { lastLoginAt: null } : {}),
      locked: false,
      roles: this.rolesOf(u.id).map((r) => ({ key: r.key, name: r.name })),
    };
  }

  private scopeAllows(userId: string, target: MockUser): boolean {
    if (this.isSuperAdmin(userId)) return true;
    const scopes = this.rolesOf(userId).flatMap((r) =>
      r.grants.filter((g) => g.key === 'core.user.read').map((g) => g.scope),
    );
    if (scopes.includes('all') || scopes.includes('company')) return true;
    return scopes.includes('own') && target.id === userId;
  }

  private sodCheck(keys: Set<string>) {
    const hit = this.sod.filter(
      (r) => r.active && keys.has(r.permissionA) && keys.has(r.permissionB),
    );
    return {
      blocked: hit.filter((r) => r.mode === 'block'),
      warned: hit.filter((r) => r.mode === 'warn'),
    };
  }

  // ------------------------------------------------------------------ HTTP

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private error(route: Route, status: number, code: string, message: string, extra: object = {}) {
    return this.json(route, status, { error: { code, message, requestId: 'req_e2e', ...extra } });
  }

  private sodBlocked(route: Route, blocked: MockSod[]) {
    return this.error(route, 422, 'BUSINESS_RULE', 'Conflicting permissions', {
      rule: 'sod_conflict',
      details: blocked.map((r) => ({
        path: 'grants',
        code: 'sod_conflict',
        message: `${r.name.en}: ${r.permissionA} + ${r.permissionB}`,
      })),
    });
  }

  private roleSummary(r: MockRole) {
    const usersCount = [...this.assignments.values()].filter((a) =>
      a.some(([id]) => id === r.id),
    ).length;
    return {
      id: r.id,
      key: r.key,
      name: r.name,
      description: null,
      isSystem: r.isSystem,
      isSuperAdmin: r.isSuperAdmin,
      active: r.active,
      usersCount,
      updatedAt: r.updatedAt,
    };
  }

  async handle(route: Route, method: string, path: string, body: unknown): Promise<void> {
    const me = this.currentUserId;
    const parts = path.split('/').filter(Boolean); // ['admin', 'roles', id, ...]
    const company = (id: string | null) =>
      [DEVELOPERS, PROPERTIES].find((c) => c.id === id)?.name ?? null;

    if (method === 'GET' && path === '/admin/permissions/catalog')
      return this.json(route, 200, MOCK_CATALOG);
    if (method === 'GET' && path === '/admin/companies') {
      return this.json(route, 200, { items: [DEVELOPERS, PROPERTIES] });
    }

    // ---------------------------------------------------------------- roles
    if (parts[1] === 'roles') {
      const role = parts[2] ? this.roles.find((r) => r.id === parts[2]) : undefined;
      if (method === 'GET' && parts.length === 2) {
        return this.json(route, 200, { items: this.roles.map((r) => this.roleSummary(r)) });
      }
      if (method === 'POST' && parts.length === 2) {
        const b = body as { key: string; name: { en: string; bn?: string } };
        if (this.roles.some((r) => r.key === b.key))
          return this.error(route, 409, 'DUPLICATE', 'Exists');
        const created: MockRole = {
          id: this.id(),
          key: b.key,
          name: b.name,
          isSystem: false,
          isSuperAdmin: false,
          active: true,
          grants: [],
          fields: [],
          updatedAt: NOW,
        };
        this.roles.push(created);
        return this.json(route, 201, { id: created.id, warnings: [] });
      }
      if (!role) return this.error(route, 404, 'NOT_FOUND', 'Role not found');
      if (method === 'GET' && parts.length === 3) {
        const holders = [...this.assignments.entries()].flatMap(([userId, list]) =>
          list
            .filter(([id]) => id === role.id)
            .map(([, companyId]) => {
              const u = this.users.find((x) => x.id === userId)!;
              return {
                userId,
                username: u.username,
                fullName: u.fullName,
                companyId,
                companyName: company(companyId),
              };
            }),
        );
        return this.json(route, 200, {
          ...this.roleSummary(role),
          grants: role.grants,
          fieldAccess: role.fields,
          holders,
        });
      }
      if (method === 'GET' && parts[3] === 'history') return this.json(route, 200, { items: [] });
      if (role.isSystem && method !== 'GET') {
        return this.error(route, 409, 'INVALID_STATE', 'System role');
      }
      if (method === 'PUT' && parts[3] === 'permissions') {
        const grants = (body as { grants: RoleGrant[] }).grants;
        const { blocked, warned } = this.sodCheck(new Set(grants.map((g) => g.key)));
        if (blocked.length) return this.sodBlocked(route, blocked);
        role.grants = grants;
        role.updatedAt = new Date(Date.parse(role.updatedAt) + 1000).toISOString();
        return this.json(route, 200, {
          warnings: warned.map((r) => ({
            ruleId: r.id,
            name: r.name,
            permissionA: r.permissionA,
            permissionB: r.permissionB,
          })),
        });
      }
      if (method === 'PUT' && parts[3] === 'field-access') {
        role.fields = (body as { rules: FieldRule[] }).rules;
        role.updatedAt = new Date(Date.parse(role.updatedAt) + 1000).toISOString();
        return route.fulfill({ status: 204 });
      }
      if (method === 'PATCH') {
        Object.assign(role, body as object);
        return route.fulfill({ status: 204 });
      }
    }

    // ---------------------------------------------------------------- users
    if (parts[1] === 'users') {
      const levels = this.fieldLevels(me);
      if (method === 'GET' && parts.length === 2) {
        const url = new URL(route.request().url());
        const q = (url.searchParams.get('q') ?? '').toLowerCase();
        const rows = this.users
          .filter((u) => this.scopeAllows(me, u))
          .filter(
            (u) => !q || `${u.username} ${u.fullName} ${u.email ?? ''}`.toLowerCase().includes(q),
          )
          .map((u) => this.visible(u, levels));
        return this.json(route, 200, {
          data: rows,
          meta: { page: 1, pageSize: 25, total: rows.length },
          fields: levels,
        });
      }
      const user = this.users.find((u) => u.id === parts[2]);
      if (!user || !this.scopeAllows(me, user))
        return this.error(route, 404, 'NOT_FOUND', 'User not found');
      if (method === 'GET' && parts.length === 3) {
        return this.json(route, 200, {
          ...this.visible(user, levels),
          mustChangePassword: false,
          lockedUntil: null,
          createdAt: NOW,
          companies: user.companies.map((companyId, i) => ({ companyId, isDefault: i === 0 })),
          isSelf: user.id === me,
          fields: levels,
          version: 1,
        });
      }
      if (method === 'GET' && parts[3] === 'roles') {
        return this.json(route, 200, {
          items: (this.assignments.get(user.id) ?? []).map(([roleId, companyId]) => {
            const r = this.roles.find((x) => x.id === roleId)!;
            return {
              roleId,
              roleKey: r.key,
              roleName: r.name,
              isSuperAdmin: r.isSuperAdmin,
              companyId,
              companyName: company(companyId),
            };
          }),
        });
      }
      if (method === 'POST' && parts[3] === 'roles') {
        const b = body as { roleId: string; companyId: string | null };
        const role = this.roles.find((r) => r.id === b.roleId)!;
        const { blocked, warned } = this.sodCheck(this.keysOf(user.id, role));
        if (blocked.length) return this.sodBlocked(route, blocked);
        this.assignments.set(user.id, [
          ...(this.assignments.get(user.id) ?? []),
          [b.roleId, b.companyId],
        ]);
        return this.json(route, 200, {
          warnings: warned.map((r) => ({
            ruleId: r.id,
            name: r.name,
            permissionA: r.permissionA,
            permissionB: r.permissionB,
          })),
        });
      }
      if (method === 'DELETE' && parts[3] === 'roles') {
        const roleId = new URL(route.request().url()).searchParams.get('roleId');
        if (user.id === me) {
          return this.error(route, 409, 'INVALID_STATE', 'Self', {
            details: [{ path: 'userId', code: 'self_protection', message: 'Not on yourself' }],
          });
        }
        const role = this.roles.find((r) => r.id === roleId);
        if (role?.isSuperAdmin) {
          const others = this.users.filter(
            (u) => u.id !== user.id && u.status === 'active' && this.isSuperAdmin(u.id),
          );
          if (!others.length) {
            return this.error(route, 409, 'INVALID_STATE', 'Last Super Admin', {
              details: [
                { path: 'roleId', code: 'last_super_admin', message: 'Last active Super Admin' },
              ],
            });
          }
        }
        this.assignments.set(
          user.id,
          (this.assignments.get(user.id) ?? []).filter(([id]) => id !== roleId),
        );
        return route.fulfill({ status: 204 });
      }
      if (method === 'GET' && parts[3] === 'overrides') return this.json(route, 200, { items: [] });
      if (method === 'GET' && parts[3] === 'history') return this.json(route, 200, { items: [] });
      if (method === 'GET' && parts[3] === 'effective') {
        const superAdmin = this.isSuperAdmin(user.id);
        const labelOf = (key: string) =>
          MOCK_CATALOG.modules
            .flatMap((m) => [...m.entities.flatMap((e) => e.permissions), ...m.resources])
            .find((p) => p.key === key)?.label ?? { en: key };
        const granted = [...this.keysOf(user.id)].sort().map((key) => ({
          key,
          label: labelOf(key),
          module: key.startsWith('re.') ? 'real_estate' : 'core_admin',
          risk: 'low' as const,
          grants: superAdmin
            ? [
                {
                  scope: 'all',
                  amountLimit: null,
                  conditional: false,
                  timeWindow: false,
                  source: { kind: 'super_admin' },
                },
              ]
            : this.rolesOf(user.id).flatMap((r) =>
                r.grants
                  .filter((g) => g.key === key)
                  .map((g) => ({
                    scope: g.scope,
                    amountLimit: g.amountLimit ?? null,
                    conditional: false,
                    timeWindow: false,
                    source: { kind: 'role', roleId: r.id, roleName: r.name },
                  })),
              ),
        }));
        return this.json(route, 200, {
          companyId: DEVELOPERS.id,
          isSuperAdmin: superAdmin,
          granted,
          denied: [],
        });
      }
    }

    // ------------------------------------------------------------------ SoD
    if (parts[1] === 'sod-rules') {
      if (method === 'GET') return this.json(route, 200, { items: this.sod });
      if (method === 'POST') {
        const b = body as Omit<MockSod, 'id' | 'active'>;
        const [a, c] = [b.permissionA, b.permissionB].sort() as [string, string];
        if (this.sod.some((r) => r.permissionA === a && r.permissionB === c)) {
          return this.error(route, 409, 'DUPLICATE', 'Exists');
        }
        const rule = {
          id: this.id(),
          name: b.name,
          permissionA: a,
          permissionB: c,
          mode: b.mode,
          active: true,
        };
        this.sod.push(rule);
        return this.json(route, 201, { id: rule.id, warnings: [] });
      }
      const rule = this.sod.find((r) => r.id === parts[2]);
      if (rule && method === 'PATCH') {
        Object.assign(rule, body as object);
        return route.fulfill({ status: 204 });
      }
      if (rule && method === 'DELETE') {
        this.sod = this.sod.filter((r) => r !== rule);
        return route.fulfill({ status: 204 });
      }
    }

    return this.error(route, 404, 'NOT_FOUND', 'Route not found');
  }
}
