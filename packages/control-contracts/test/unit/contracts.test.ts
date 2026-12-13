import { describe, expect, it } from 'vitest';

import {
  IssueRegistryTokenRequestSchema,
  RevokeRegistryTokenRequestSchema,
  VENDOR_PERMISSIONS,
  VENDOR_ROLE_PERMISSIONS,
  VENDOR_ROLES,
  VendorLoginRequestSchema,
  VendorLoginResponseSchema,
  VendorMeResponseSchema,
  vendorPermissions,
} from '../../src/index.js';

describe('vendor permissions', () => {
  it('has unique keys with known prefixes', () => {
    const keys = VENDOR_PERMISSIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^(cp|studio)\.[a-z_]+\.[a-z_]+$/);
  });

  it('gives every role only catalog keys; the owner has all of them', () => {
    const all = new Set(VENDOR_PERMISSIONS.map((p) => p.key));
    for (const role of VENDOR_ROLES)
      for (const k of vendorPermissions(role)) expect(all.has(k), `${role}: ${k}`).toBe(true);
    expect(new Set(VENDOR_ROLE_PERMISSIONS.owner)).toEqual(all);
    expect(VENDOR_ROLE_PERMISSIONS.admin).not.toContain('cp.vendor_user.write');
    expect(VENDOR_ROLE_PERMISSIONS.consultant).toContain('studio.package.publish');
    expect(VENDOR_ROLE_PERMISSIONS.support).not.toContain('cp.license.issue');
    expect(VENDOR_ROLE_PERMISSIONS.finance).toContain('cp.subscription.write');
  });
});

describe('auth contracts', () => {
  it('never signs in from the password step alone', () => {
    expect(VendorLoginResponseSchema.safeParse({ stage: 'full' }).success).toBe(false);
    expect(VendorLoginResponseSchema.parse({ stage: 'enroll' }).stage).toBe('enroll');
    expect(
      VendorLoginRequestSchema.parse({ email: ' owner@vendor.test ', password: 'x' }).email,
    ).toBe('owner@vendor.test');
  });

  it('describes the signed-in vendor user', () => {
    const me = VendorMeResponseSchema.parse({
      user: {
        id: '0190f5a2-0000-7000-8000-000000000001',
        name: 'Owner',
        email: 'o@v.test',
        role: 'owner',
        locale: 'en',
        mfaEnabled: true,
        mustChangePassword: false,
      },
      stage: 'full',
      permissions: ['cp.client.read'],
    });
    expect(me.user.role).toBe('owner');
    expect(
      VendorMeResponseSchema.safeParse({ ...me, user: { ...me.user, role: 'god' } }).success,
    ).toBe(false);
  });
});

describe('registry access contracts', () => {
  it('needs a label to issue and a reason to revoke', () => {
    expect(IssueRegistryTokenRequestSchema.safeParse({ label: '  ' }).success).toBe(false);
    expect(IssueRegistryTokenRequestSchema.parse({ label: ' Main VPS ' }).label).toBe('Main VPS');
    expect(RevokeRegistryTokenRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
  });
});
