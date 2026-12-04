// core_admin manifest (docs/08-MODULES/core-admin.md, 09 §2.1): always on; its permissions.
import { defineModule, entityPermissions, menuPermissions } from '@nexus/core-metadata';

export const manifest = defineModule({
  key: 'core_admin',
  permissionPrefix: 'core',
  label: { en: 'Administration', bn: 'প্রশাসন' },
  alwaysOn: true,
  permissions: [
    ...entityPermissions('core.user', { en: 'users', bn: 'ব্যবহারকারী' }, [
      'read',
      'create',
      'update',
      'delete',
      'export',
      'print',
    ]),
    ...entityPermissions('core.role', { en: 'roles', bn: 'রোল' }, [
      'read',
      'create',
      'update',
      'delete',
      'export',
      {
        action: 'import',
        label: { en: 'Import roles from a file', bn: 'ফাইল থেকে রোল ইমপোর্ট' },
        risk: 'high',
      },
      {
        action: 'assign',
        label: { en: 'Assign roles to users', bn: 'ব্যবহারকারীকে রোল দেওয়া' },
        risk: 'high',
      },
    ]),
    ...entityPermissions('core.rbac', { en: 'access control', bn: 'অ্যাক্সেস নিয়ন্ত্রণ' }, [
      {
        action: 'override',
        label: { en: 'Grant or deny single permissions', bn: 'একক অনুমতি দেওয়া বা বাতিল' },
        risk: 'high',
      },
      {
        action: 'view_as',
        label: { en: 'View as another user', bn: 'অন্য ব্যবহারকারী হিসেবে দেখা' },
        risk: 'high',
      },
      {
        action: 'approve',
        label: {
          en: 'Approve high-risk access changes',
          bn: 'উচ্চ-ঝুঁকির অ্যাক্সেস পরিবর্তন অনুমোদন',
        },
        risk: 'high',
      },
      {
        action: 'delegate',
        label: { en: 'Manage delegations', bn: 'দায়িত্ব হস্তান্তর পরিচালনা' },
        risk: 'high',
      },
      {
        action: 'sod',
        label: { en: 'Manage segregation-of-duties rules', bn: 'দায়িত্ব পৃথকীকরণ নিয়ম পরিচালনা' },
        risk: 'medium',
      },
    ]),
    ...entityPermissions('core.company', { en: 'companies', bn: 'কোম্পানি' }, [
      'read',
      'create',
      'update',
      'delete',
    ]),
    ...entityPermissions('core.settings', { en: 'settings', bn: 'সেটিংস' }, ['read', 'update']),
    ...entityPermissions('core.audit', { en: 'the audit log', bn: 'অডিট লগ' }, ['read', 'export']),
    ...entityPermissions('core.file', { en: 'files', bn: 'ফাইল' }, [
      {
        action: 'upload',
        label: { en: 'Upload files', bn: 'ফাইল আপলোড' },
        risk: 'low',
      },
    ]),
    ...entityPermissions('core.number_series', { en: 'number series', bn: 'নম্বর সিরিজ' }, [
      'read',
      'create',
      {
        action: 'update',
        label: { en: 'Edit number series', bn: 'নম্বর সিরিজ সম্পাদনা' },
        risk: 'medium',
      },
    ]),
    ...entityPermissions('core.import', { en: 'data imports', bn: 'ডেটা ইমপোর্ট' }, [
      'read',
      'create',
    ]),
    ...entityPermissions('core.system', { en: 'system information', bn: 'সিস্টেম তথ্য' }, [
      'read',
      'update',
      {
        action: 'jobs',
        label: {
          en: 'Run background jobs and set them to Auto or Manual',
          bn: 'ব্যাকগ্রাউন্ড কাজ চালানো ও স্বয়ংক্রিয়/ম্যানুয়াল ঠিক করা',
        },
        risk: 'high',
      },
    ]),
    // Vendor-locked (09 §2.2): in the catalog for completeness, never grantable by a client.
    {
      key: 'system.license.view_keys',
      label: { en: 'View license keys', bn: 'লাইসেন্স কী দেখা' },
      risk: 'high',
      supportsScope: false,
    },
    {
      key: 'system.package.apply',
      label: { en: 'Apply configuration packages', bn: 'কনফিগারেশন প্যাকেজ প্রয়োগ' },
      risk: 'high',
      supportsScope: false,
    },
    ...menuPermissions([
      { key: 'home.dashboard', label: { en: 'Dashboard', bn: 'ড্যাশবোর্ড' } },
      { key: 'admin.users', label: { en: 'Users', bn: 'ব্যবহারকারী' } },
      { key: 'admin.roles', label: { en: 'Roles & permissions', bn: 'রোল ও অনুমতি' } },
      { key: 'admin.sod', label: { en: 'Separation of duties', bn: 'দায়িত্ব পৃথকীকরণ' } },
      { key: 'admin.approvals', label: { en: 'Access approvals', bn: 'অ্যাক্সেস অনুমোদন' } },
      { key: 'admin.number_series', label: { en: 'Number series', bn: 'নম্বর সিরিজ' } },
    ]),
  ],
  entities: [
    {
      key: 'core.user',
      label: { en: 'User', bn: 'ব্যবহারকারী' },
      fields: [
        { name: 'username', label: { en: 'Username', bn: 'ইউজারনেম' } },
        { name: 'full_name', label: { en: 'Full name', bn: 'পূর্ণ নাম' } },
        { name: 'email', label: { en: 'E-mail', bn: 'ই-মেইল' }, sensitive: true },
        { name: 'phone', label: { en: 'Phone', bn: 'ফোন' }, sensitive: true },
        { name: 'status', label: { en: 'Status', bn: 'অবস্থা' } },
        { name: 'last_login_at', label: { en: 'Last sign-in', bn: 'সর্বশেষ সাইন ইন' } },
        { name: 'mfa_enabled', label: { en: 'Two-step verification', bn: 'দুই-ধাপের যাচাই' } },
      ],
    },
  ],
});
