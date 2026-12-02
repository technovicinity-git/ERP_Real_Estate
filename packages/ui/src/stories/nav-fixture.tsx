// Shared navigation data for the Sidebar and AppShell stories (EN/BN).
import {
  ApprovalIcon,
  BankIcon,
  BookingIcon,
  BuildingIcon,
  DashboardIcon,
  MoneyReceiptIcon,
  ReportIcon,
  SettingsIcon,
} from '@nexus/icons';

import type { SidebarGroup } from '../layout/Sidebar.js';
import { type Copy, pick } from './copy.js';

const labels: Copy<Record<string, string>> = {
  en: {
    main: 'Overview',
    dashboard: 'Dashboard',
    approvals: 'Approvals',
    re: 'Real Estate',
    projects: 'Projects and units',
    bookings: 'Bookings',
    collections: 'Collections and money receipts',
    acc: 'Accounting',
    vouchers: 'Vouchers',
    reports: 'Reports',
    settings: 'Settings',
  },
  bn: {
    main: 'সারসংক্ষেপ',
    dashboard: 'ড্যাশবোর্ড',
    approvals: 'অনুমোদন',
    re: 'রিয়েল এস্টেট',
    projects: 'প্রকল্প ও ইউনিট',
    bookings: 'বুকিং',
    collections: 'কালেকশন ও মানি রসিদ',
    acc: 'হিসাব',
    vouchers: 'ভাউচার',
    reports: 'রিপোর্ট',
    settings: 'সেটিংস',
  },
};

export function navGroups(globals: Record<string, unknown>): SidebarGroup[] {
  const l = pick(globals, labels);
  return [
    {
      id: 'main',
      label: l['main'] ?? '',
      items: [
        { id: 'dash', label: l['dashboard'] ?? '', href: '#', icon: <DashboardIcon size={20} /> },
        {
          id: 'appr',
          label: l['approvals'] ?? '',
          href: '#',
          icon: <ApprovalIcon size={20} />,
          badge: '3',
        },
      ],
    },
    {
      id: 're',
      label: l['re'] ?? '',
      items: [
        { id: 'proj', label: l['projects'] ?? '', href: '#', icon: <BuildingIcon size={20} /> },
        {
          id: 'book',
          label: l['bookings'] ?? '',
          href: '#',
          icon: <BookingIcon size={20} />,
          active: true,
        },
        {
          id: 'coll',
          label: l['collections'] ?? '',
          href: '#',
          icon: <MoneyReceiptIcon size={20} />,
        },
      ],
    },
    {
      id: 'acc',
      label: l['acc'] ?? '',
      items: [
        { id: 'vou', label: l['vouchers'] ?? '', href: '#', icon: <BankIcon size={20} /> },
        { id: 'rep', label: l['reports'] ?? '', href: '#', icon: <ReportIcon size={20} /> },
        { id: 'set', label: l['settings'] ?? '', href: '#', icon: <SettingsIcon size={20} /> },
      ],
    },
  ];
}
