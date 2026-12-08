// The signed-in user for unit tests and mocked E2E (shape of GET /api/v1/auth/me).
import type { MeResponse } from '@nexus/contracts';
import { menuPermission } from '@nexus/core-metadata';

import { SHELL_FIXTURE } from '../../src/features/shell/fixtures';

/** Every menu item of the shell fixture: what a fully privileged user sees. */
export const ALL_MENU_PERMISSIONS = SHELL_FIXTURE.menu.groups.flatMap((g) =>
  g.items.map((i) => menuPermission(i.key)),
);

export const DEVELOPERS = {
  id: '0190f5a2-0000-7000-8000-000000000001',
  code: 'NDL',
  name: 'Nexus Developers Ltd.',
};
export const PROPERTIES = {
  id: '0190f5a2-0000-7000-8000-000000000002',
  code: 'NPL',
  name: 'Nexus Properties Ltd.',
};

export function meFixture(
  overrides: Partial<MeResponse> & { mustChangePassword?: boolean } = {},
): MeResponse {
  const { mustChangePassword = false, ...rest } = overrides;
  return {
    user: {
      id: '0190f5a2-0000-7000-8000-0000000000aa',
      username: 'salma',
      fullName: 'Salma Begum',
      email: 'salma@demo.test',
      locale: 'en',
      tz: 'Asia/Dhaka',
      mustChangePassword,
      mfaEnabled: false,
      kind: 'staff',
    },
    isSuperAdmin: false,
    roles: [{ key: 'sales_executive', name: { en: 'Sales executive', bn: 'বিক্রয় নির্বাহী' } }],
    companies: [
      { ...DEVELOPERS, isDefault: true, branchIds: null },
      { ...PROPERTIES, isDefault: false, branchIds: null },
    ],
    defaultCompanyId: DEVELOPERS.id,
    permissions: ALL_MENU_PERMISSIONS,
    mfa: { enabled: false, recoveryCodesRemaining: 0 },
    session: { expiresAt: '2026-12-02T16:00:00.000Z', idleTimeoutMinutes: 30 },
    ...rest,
  };
}
