// Vendor permission keys (docs/04 §1, 09 §2.1 `studio` prefix). Vendor roles are bundles of
// keys; code and UI check keys, never role names (AGENTS rule 12). The bundles are fixed in
// code for now (P3-01); P3-02 onwards may let the Owner edit them.

export const VENDOR_ROLES = ['owner', 'admin', 'consultant', 'support', 'finance'] as const;
export type VendorRole = (typeof VENDOR_ROLES)[number];

export interface VendorPermission {
  key: string;
  area: string;
  /** Changes money, licenses or who can sign in. */
  risk: 'low' | 'medium' | 'high';
}

const P = (
  key: string,
  area: string,
  risk: VendorPermission['risk'] = 'low',
): VendorPermission => ({ key, area, risk });

/** Every key of the Control Plane, by area (04 §1). */
export const VENDOR_PERMISSIONS: readonly VendorPermission[] = [
  P('cp.client.read', 'clients'),
  P('cp.client.write', 'clients', 'medium'),
  P('cp.instance.read', 'instances'),
  P('cp.instance.write', 'instances', 'medium'),
  P('cp.catalog.read', 'catalog'),
  P('cp.catalog.write', 'catalog', 'high'),
  P('cp.subscription.read', 'subscriptions'),
  P('cp.subscription.write', 'subscriptions', 'high'),
  P('cp.license.read', 'licenses'),
  P('cp.license.issue', 'licenses', 'high'),
  P('cp.license.revoke', 'licenses', 'high'),
  P('cp.package.read', 'packages'),
  P('cp.release.read', 'releases'),
  P('cp.release.write', 'releases', 'high'),
  P('cp.plugin.read', 'plugins'),
  P('cp.plugin.write', 'plugins', 'high'),
  P('cp.monitoring.read', 'monitoring'),
  P('cp.support.read', 'support'),
  P('cp.support.write', 'support', 'medium'),
  P('cp.vendor_user.read', 'vendor users'),
  P('cp.vendor_user.write', 'vendor users', 'high'),
  P('cp.audit.read', 'audit'),
  P('studio.form.edit', 'studio', 'medium'),
  P('studio.workflow.edit', 'studio', 'medium'),
  P('studio.report.edit', 'studio', 'medium'),
  P('studio.print.edit', 'studio', 'medium'),
  P('studio.package.publish', 'studio', 'high'),
  /** JSON of rules and compiled SQL in the designers (admins). */
  P('studio.advanced.view', 'studio', 'medium'),
];

const ALL = VENDOR_PERMISSIONS.map((p) => p.key);
const READ = ALL.filter((k) => k.endsWith('.read'));

/** Role → keys. Owner: everything. Admin: everything but managing vendor staff. */
export const VENDOR_ROLE_PERMISSIONS: Readonly<Record<VendorRole, readonly string[]>> = {
  owner: ALL,
  admin: ALL.filter((k) => k !== 'cp.vendor_user.write'),
  consultant: [
    ...[
      'cp.client.read',
      'cp.instance.read',
      'cp.catalog.read',
      'cp.subscription.read',
      'cp.package.read',
      'cp.release.read',
      'cp.monitoring.read',
    ],
    ...ALL.filter((k) => k.startsWith('studio.') && k !== 'studio.advanced.view'),
  ],
  support: [
    'cp.client.read',
    'cp.instance.read',
    'cp.license.read',
    'cp.monitoring.read',
    'cp.support.read',
    'cp.support.write',
    'cp.release.read',
  ],
  finance: [
    'cp.client.read',
    'cp.instance.read',
    'cp.subscription.read',
    'cp.subscription.write',
    'cp.license.read',
    'cp.audit.read',
  ],
};

export function vendorPermissions(role: VendorRole): readonly string[] {
  return VENDOR_ROLE_PERMISSIONS[role];
}

/** Every read key (for checks such as "can see anything at all"). */
export const VENDOR_READ_PERMISSIONS: readonly string[] = READ;
