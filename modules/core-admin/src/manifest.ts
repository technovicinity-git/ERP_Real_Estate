// core_admin manifest (docs/08-MODULES/core-admin.md, 09 §2.1): always on; its permissions.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { costCenter, masterViews, party } from './masters.js';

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
    // In-app feedback (P9-13): sending needs only a session (the user's own message); reading
    // what the users of this installation sent needs this key.
    ...entityPermissions('core.feedback', { en: 'feedback', bn: 'মতামত' }, ['read']),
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
    ...entityPermissions(
      'core.integration',
      { en: 'integrations (e-mail, SMS)', bn: 'ইন্টিগ্রেশন (ই-মেইল, এসএমএস)' },
      [
        'read',
        {
          action: 'update',
          label: {
            en: 'Set up e-mail/SMS providers and message texts',
            bn: 'ই-মেইল/এসএমএস প্রোভাইডার ও বার্তার লেখা ঠিক করা',
          },
          risk: 'high',
        },
      ],
    ),
    ...entityPermissions('core.message_log', { en: 'the message log', bn: 'বার্তা লগ' }, [
      'read',
      {
        action: 'retry',
        label: { en: 'Resend failed messages', bn: 'ব্যর্থ বার্তা আবার পাঠানো' },
        risk: 'low',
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
    ...entityPermissions('core.party', { en: 'parties', bn: 'পক্ষ' }, [...CRUD_ACTIONS, 'import']),
    ...entityPermissions('core.cost_center', { en: 'cost centres', bn: 'খরচ কেন্দ্র' }, CRUD_ACTIONS),
    ...menuPermissions([
      { key: 'home.dashboard', label: { en: 'Dashboard', bn: 'ড্যাশবোর্ড' } },
      { key: 'home.approvals', label: { en: 'Approvals', bn: 'অনুমোদন' } },
      { key: 'admin.setup', label: { en: 'Setup checklist', bn: 'সেটআপ চেকলিস্ট' } },
      { key: 'admin.company', label: { en: 'Company profile', bn: 'কোম্পানির প্রোফাইল' } },
      { key: 'admin.users', label: { en: 'Users', bn: 'ব্যবহারকারী' } },
      { key: 'admin.roles', label: { en: 'Roles & permissions', bn: 'রোল ও অনুমতি' } },
      { key: 'admin.sod', label: { en: 'Separation of duties', bn: 'দায়িত্ব পৃথকীকরণ' } },
      { key: 'admin.approvals', label: { en: 'Access approvals', bn: 'অ্যাক্সেস অনুমোদন' } },
      { key: 'admin.number_series', label: { en: 'Number series', bn: 'নম্বর সিরিজ' } },
      { key: 'admin.integrations', label: { en: 'Integrations', bn: 'ইন্টিগ্রেশন' } },
      { key: 'admin.message_templates', label: { en: 'Message templates', bn: 'বার্তার টেমপ্লেট' } },
      { key: 'admin.message_log', label: { en: 'Message log', bn: 'বার্তা লগ' } },
      { key: 'admin.settings', label: { en: 'Settings', bn: 'সেটিংস' } },
      { key: 'admin.feedback', label: { en: 'Feedback sent', bn: 'পাঠানো মতামত' } },
      { key: 'masters.parties', label: { en: 'Parties', bn: 'পক্ষসমূহ' } },
      { key: 'masters.cost_centers', label: { en: 'Cost centres', bn: 'খরচ কেন্দ্র' } },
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
  // Messages this module sends (P1-10). The client may change the wording in platform settings.
  messageTemplates: [
    {
      key: 'core.scheduled_report',
      label: { en: 'Scheduled report', bn: 'নির্ধারিত রিপোর্ট' },
      variables: [
        { name: 'report', label: { en: 'Report', bn: 'রিপোর্ট' }, example: 'Monthly collection' },
        { name: 'schedule', label: { en: 'Schedule', bn: 'সূচি' }, example: 'Every Monday' },
        { name: 'date', label: { en: 'Date', bn: 'তারিখ' }, example: '2026-12-07' },
        { name: 'rows', label: { en: 'Rows', bn: 'সারি' }, example: '128' },
      ],
      defaults: {
        email: {
          en: {
            subject: '{{report}} — {{date}}',
            body: 'Attached: {{report}} ({{rows}} rows), sent by the schedule “{{schedule}}”.',
          },
          bn: {
            subject: '{{report}} — {{date}}',
            body: 'সংযুক্ত: {{report}} ({{rows}} সারি), সূচি “{{schedule}}” অনুযায়ী পাঠানো।',
          },
        },
      },
    },
    {
      key: 'core.automation_notice',
      label: { en: 'Automation notice', bn: 'স্বয়ংক্রিয় বার্তা' },
      variables: [
        {
          name: 'message_en',
          label: { en: 'Message (English)', bn: 'বার্তা (ইংরেজি)' },
          example: 'Installment due today',
        },
        {
          name: 'message_bn',
          label: { en: 'Message (Bangla)', bn: 'বার্তা (বাংলা)' },
          example: 'আজ কিস্তি বকেয়া',
        },
      ],
      defaults: {
        in_app: {
          en: { subject: 'Notice', body: '{{message_en}}' },
          bn: { subject: 'বিজ্ঞপ্তি', body: '{{message_bn}}' },
        },
      },
    },
    {
      key: 'core.password_reset',
      label: { en: 'Password reset code', bn: 'পাসওয়ার্ড রিসেট কোড' },
      variables: [
        { name: 'name', label: { en: 'Full name', bn: 'পূর্ণ নাম' }, example: 'Salma Begum' },
        { name: 'code', label: { en: 'Reset code', bn: 'রিসেট কোড' }, example: '482913' },
        {
          name: 'minutes',
          label: { en: 'Valid for (minutes)', bn: 'মেয়াদ (মিনিট)' },
          example: '10',
        },
        { name: 'app', label: { en: 'Application name', bn: 'অ্যাপের নাম' }, example: 'Nexus ERP' },
      ],
      defaults: {
        email: {
          en: {
            subject: 'Your {{app}} password reset code',
            body: 'Hello {{name}},\n\nSomeone asked to reset the password of your {{app}} account. Enter this code on the reset page:\n\n{{code}}\n\nThe code works once and expires in {{minutes|number}} minutes.\nIf you didn’t ask for this, ignore this e-mail — your password stays the same.\nWe will never ask you for this code by phone or chat.\n\n— {{app}}',
          },
          bn: {
            subject: 'আপনার {{app}} পাসওয়ার্ড রিসেট কোড',
            body: 'প্রিয় {{name}},\n\nআপনার {{app}} অ্যাকাউন্টের পাসওয়ার্ড রিসেট করার অনুরোধ করা হয়েছে। রিসেট পেজে এই কোডটি দিন:\n\n{{code}}\n\nকোডটি একবারই কাজ করবে এবং {{minutes|number}} মিনিট পর মেয়াদ শেষ হবে।\nআপনি অনুরোধ না করে থাকলে এই ই-মেইলটি উপেক্ষা করুন — আপনার পাসওয়ার্ড বদলাবে না।\nআমরা কখনো ফোন বা চ্যাটে এই কোড চাইব না।\n\n— {{app}}',
          },
        },
      },
    },
    {
      key: 'core.test_message',
      label: { en: 'Test message', bn: 'পরীক্ষামূলক বার্তা' },
      variables: [
        { name: 'provider', label: { en: 'Provider', bn: 'প্রোভাইডার' }, example: 'Company SMTP' },
        { name: 'app', label: { en: 'Application name', bn: 'অ্যাপের নাম' }, example: 'Nexus ERP' },
      ],
      defaults: {
        email: {
          en: {
            subject: '{{app}}: test e-mail',
            body: 'This is a test e-mail from {{app}} through “{{provider}}”. E-mail delivery works.',
          },
          bn: {
            subject: '{{app}}: পরীক্ষামূলক ই-মেইল',
            body: '“{{provider}}” দিয়ে {{app}} থেকে এটি একটি পরীক্ষামূলক ই-মেইল। ই-মেইল পাঠানো কাজ করছে।',
          },
        },
        sms: {
          en: { body: '{{app}} test SMS via {{provider}}. SMS delivery works.' },
          bn: { body: '{{provider}} দিয়ে {{app}} পরীক্ষামূলক এসএমএস। এসএমএস কাজ করছে।' },
        },
      },
    },
    {
      key: 'core.access_change_approved',
      label: { en: 'Access change approved', bn: 'অ্যাক্সেস পরিবর্তন অনুমোদিত' },
      variables: [
        { name: 'keys', label: { en: 'Permissions', bn: 'অনুমতি' }, example: 'acc.voucher.approve' },
        { name: 'by', label: { en: 'Approved by', bn: 'অনুমোদনকারী' }, example: 'Karim Ahmed' },
      ],
      defaults: {
        in_app: {
          en: {
            subject: 'Your access change was approved',
            body: '{{keys}} — approved by {{by}}.',
          },
          bn: {
            subject: 'আপনার অ্যাক্সেস পরিবর্তন অনুমোদিত হয়েছে',
            body: '{{keys}} — {{by}} অনুমোদন করেছেন।',
          },
        },
      },
    },
    {
      key: 'core.access_change_rejected',
      label: { en: 'Access change rejected', bn: 'অ্যাক্সেস পরিবর্তন বাতিল' },
      variables: [
        { name: 'keys', label: { en: 'Permissions', bn: 'অনুমতি' }, example: 'acc.voucher.approve' },
        { name: 'by', label: { en: 'Rejected by', bn: 'বাতিলকারী' }, example: 'Karim Ahmed' },
        {
          name: 'reason',
          label: { en: 'Reason', bn: 'কারণ' },
          example: 'Not needed for this role',
        },
      ],
      defaults: {
        in_app: {
          en: {
            subject: 'Your access change was rejected',
            body: '{{keys}} — rejected by {{by}}: {{reason}}',
          },
          bn: {
            subject: 'আপনার অ্যাক্সেস পরিবর্তন বাতিল হয়েছে',
            body: '{{keys}} — {{by}} বাতিল করেছেন: {{reason}}',
          },
        },
      },
    },
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
    entities: [party, costCenter],
    views: masterViews,
    menus: [
      {
        key: 'masters',
        label: { en: 'Master data', bn: 'মাস্টার ডেটা' },
        order: 150,
        items: [
          {
            key: 'masters.parties',
            label: { en: 'Parties', bn: 'পক্ষসমূহ' },
            icon: 'employee',
            path: '/e/core_admin/party',
          },
          {
            key: 'masters.cost_centers',
            label: { en: 'Cost centres', bn: 'খরচ কেন্দ্র' },
            icon: 'project',
            path: '/e/core_admin/cost_center',
          },
        ],
      },
      {
        key: 'home',
        label: {
          en: 'Home',
          bn: 'হোম',
        },
        items: [
          {
            key: 'home.dashboard',
            label: {
              en: 'Dashboard',
              bn: 'ড্যাশবোর্ড',
            },
            icon: 'dashboard',
            path: '/',
          },
          {
            key: 'home.approvals',
            label: { en: 'Approvals', bn: 'অনুমোদন' },
            icon: 'approval',
            path: '/approvals',
          },
        ],
        order: 0,
      },
      {
        key: 'admin',
        label: {
          en: 'Administration',
          bn: 'প্রশাসন',
        },
        items: [
          {
            key: 'admin.setup',
            label: {
              en: 'Setup checklist',
              bn: 'সেটআপ চেকলিস্ট',
            },
            icon: 'approval',
            path: '/admin/setup',
          },
          {
            key: 'admin.company',
            label: {
              en: 'Company profile',
              bn: 'কোম্পানির প্রোফাইল',
            },
            icon: 'settings',
            path: '/admin/company',
          },
          {
            key: 'admin.users',
            label: {
              en: 'Users',
              bn: 'ব্যবহারকারী',
            },
            icon: 'employee',
            path: '/admin/users',
          },
          {
            key: 'admin.roles',
            label: {
              en: 'Roles & permissions',
              bn: 'রোল ও অনুমতি',
            },
            icon: 'key',
            path: '/admin/roles',
          },
          {
            key: 'admin.sod',
            label: {
              en: 'Separation of duties',
              bn: 'দায়িত্ব পৃথকীকরণ',
            },
            icon: 'lock',
            path: '/admin/sod',
          },
          {
            key: 'admin.approvals',
            label: {
              en: 'Access approvals',
              bn: 'অ্যাক্সেস অনুমোদন',
            },
            icon: 'approval',
            path: '/admin/approvals',
          },
          {
            key: 'admin.number_series',
            label: {
              en: 'Number series',
              bn: 'নম্বর সিরিজ',
            },
            icon: 'settings',
            path: '/admin/number-series',
          },
          {
            key: 'admin.integrations',
            label: {
              en: 'Integrations',
              bn: 'ইন্টিগ্রেশন',
            },
            icon: 'settings',
            path: '/admin/integrations',
          },
          {
            key: 'admin.message_templates',
            label: {
              en: 'Message templates',
              bn: 'বার্তার টেমপ্লেট',
            },
            icon: 'edit',
            path: '/admin/message-templates',
          },
          {
            key: 'admin.message_log',
            label: {
              en: 'Message log',
              bn: 'বার্তা লগ',
            },
            icon: 'history',
            path: '/admin/message-log',
          },
          {
            key: 'admin.settings',
            label: {
              en: 'Settings',
              bn: 'সেটিংস',
            },
            icon: 'settings',
            path: '/admin/settings',
          },
          {
            key: 'admin.feedback',
            label: {
              en: 'Feedback sent',
              bn: 'পাঠানো মতামত',
            },
            icon: 'history',
            path: '/admin/feedback',
          },
        ],
        order: 900,
      },
    ],
    featureFlags: [
      {
        // The client decides whether its users may send feedback (it leaves their server).
        key: 'core_admin.feedback',
        label: {
          en: 'Users can send feedback to Nexus support',
          bn: 'ব্যবহারকারীরা Nexus সাপোর্টে মতামত পাঠাতে পারবেন',
        },
        default: true,
      },
    ],
  },
});
