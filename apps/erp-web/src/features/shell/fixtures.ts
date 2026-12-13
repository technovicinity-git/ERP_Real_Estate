// Demo shell data for tests and the mocked E2E API. The real menu comes from GET /meta/bootstrap
// (P2-11, module manifests' `metadata.menus`); this mirrors those groups:
//   menu      → what /meta/bootstrap answers in tests
//   branding  → tenant settings (P1-01): a demo client brand, so the AA-adjusting brand
//               pipeline and the logo slot are exercised end to end (14 §2)
// It must conform to the Menu schema (test/shell-fixtures.test.ts checks it, and that every
// icon exists). Links to screens not built yet show the 404 page inside the shell.
// The user's companies come from GET /auth/me (P1-02), not from here.
import type { Menu } from '@nexus/core-metadata';

export interface ShellBranding {
  /** The client's name: shown next to the logo, and the logo's text alternative. */
  name: string;
  /** Same-origin path or URL of the logo (square works best), or null for none. */
  logoUrl: string | null;
  /** Brand colour (#rrggbb); adjusted for AA contrast before use. Null = Nexus default. */
  primaryColor: string | null;
}

export interface ShellData {
  menu: Menu;
  branding: ShellBranding;
}

export const SHELL_FIXTURE: ShellData = {
  menu: {
    key: 'main',
    groups: [
      {
        key: 'home',
        label: { en: 'Home', bn: 'হোম' },
        items: [
          {
            key: 'home.dashboard',
            label: { en: 'Dashboard', bn: 'ড্যাশবোর্ড' },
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
      },
      {
        key: 're',
        label: { en: 'Real estate', bn: 'রিয়েল এস্টেট' },
        items: [
          {
            key: 're.projects',
            label: { en: 'Projects', bn: 'প্রকল্প' },
            icon: 'project',
            path: '/real-estate/projects',
          },
          {
            key: 're.units',
            label: { en: 'Units', bn: 'ইউনিট' },
            icon: 'unit',
            path: '/real-estate/units',
          },
          {
            key: 're.bookings',
            label: { en: 'Bookings', bn: 'বুকিং' },
            icon: 'booking',
            path: '/real-estate/bookings',
          },
          {
            key: 're.sales',
            label: { en: 'Sales', bn: 'বিক্রয়' },
            icon: 'contract',
            path: '/real-estate/sales',
          },
          {
            key: 're.collections',
            label: { en: 'Collections', bn: 'আদায়' },
            icon: 'money-receipt',
            path: '/real-estate/collections',
          },
        ],
      },
      {
        key: 'acc',
        label: { en: 'Accounting', bn: 'হিসাব' },
        items: [
          {
            key: 'acc.vouchers',
            label: { en: 'Vouchers', bn: 'ভাউচার' },
            icon: 'cash',
            path: '/accounting/vouchers',
          },
          {
            key: 'acc.ledger',
            label: { en: 'General ledger', bn: 'সাধারণ খতিয়ান' },
            icon: 'bank',
            path: '/accounting/ledger',
          },
        ],
      },
      {
        key: 'crm',
        label: { en: 'CRM', bn: 'সিআরএম' },
        items: [
          {
            key: 'crm.leads',
            label: { en: 'Leads', bn: 'লিড' },
            icon: 'agent',
            path: '/crm/leads',
          },
        ],
      },
      {
        key: 'admin',
        label: { en: 'Administration', bn: 'প্রশাসন' },
        items: [
          {
            key: 'admin.users',
            label: { en: 'Users', bn: 'ব্যবহারকারী' },
            icon: 'employee',
            path: '/admin/users',
          },
          {
            key: 'admin.roles',
            label: { en: 'Roles & permissions', bn: 'রোল ও অনুমতি' },
            icon: 'key',
            path: '/admin/roles',
          },
          {
            key: 'admin.sod',
            label: { en: 'Separation of duties', bn: 'দায়িত্ব পৃথকীকরণ' },
            icon: 'lock',
            path: '/admin/sod',
          },
          {
            key: 'admin.approvals',
            label: { en: 'Access approvals', bn: 'অ্যাক্সেস অনুমোদন' },
            icon: 'approval',
            path: '/admin/approvals',
          },
          {
            key: 'admin.number_series',
            label: { en: 'Number series', bn: 'নম্বর সিরিজ' },
            icon: 'settings',
            path: '/admin/number-series',
          },
          {
            key: 'admin.integrations',
            label: { en: 'Integrations', bn: 'ইন্টিগ্রেশন' },
            icon: 'settings',
            path: '/admin/integrations',
          },
          {
            key: 'admin.message_templates',
            label: { en: 'Message templates', bn: 'বার্তার টেমপ্লেট' },
            icon: 'edit',
            path: '/admin/message-templates',
          },
          {
            key: 'admin.message_log',
            label: { en: 'Message log', bn: 'বার্তা লগ' },
            icon: 'history',
            path: '/admin/message-log',
          },
          {
            key: 'admin.settings',
            label: { en: 'Settings', bn: 'সেটিংস' },
            icon: 'settings',
            path: '/admin/settings',
          },
        ],
      },
      {
        key: 'rpt',
        label: { en: 'Reports', bn: 'রিপোর্ট' },
        items: [
          {
            key: 'rpt.all',
            label: { en: 'All reports', bn: 'সব রিপোর্ট' },
            icon: 'report',
            path: '/reports',
          },
          {
            key: 'rpt.collections',
            label: { en: 'Collection report', bn: 'আদায় রিপোর্ট' },
            icon: 'report',
            path: '/reports/collections',
          },
        ],
      },
    ],
  },
  branding: {
    name: 'Nexus Demo Developers',
    logoUrl: '/brand/demo-logo.svg',
    primaryColor: '#0e7490',
  },
};
