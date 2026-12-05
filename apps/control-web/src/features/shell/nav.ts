// The console's navigation. Each item names the permission key that opens it (none = every
// signed-in vendor user); groups without a visible item disappear. Instances, subscriptions and
// licenses open from a client; packages, releases and support come with later P3 tasks.
import type { MessageKey } from '@nexus/i18n';

export interface NavItem {
  id: 'overview' | 'clients' | 'catalog' | 'alerts' | 'security';
  label: MessageKey;
  href: string;
  permission?: string;
}

export interface NavGroup {
  id: string;
  label: MessageKey;
  items: NavItem[];
}

const NAV: NavGroup[] = [
  {
    id: 'console',
    label: 'cp.nav.console',
    items: [
      { id: 'overview', label: 'cp.nav.overview', href: '/' },
      { id: 'clients', label: 'cp.nav.clients', href: '/clients', permission: 'cp.client.read' },
      { id: 'catalog', label: 'cp.nav.catalog', href: '/catalog', permission: 'cp.catalog.read' },
      { id: 'alerts', label: 'cp.nav.alerts', href: '/alerts', permission: 'cp.monitoring.read' },
    ],
  },
  {
    id: 'account',
    label: 'cp.nav.account',
    items: [{ id: 'security', label: 'cp.nav.security', href: '/security' }],
  },
];

export function consoleNav(can: (key: string) => boolean): NavGroup[] {
  return NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.permission || can(i.permission)),
  })).filter((g) => g.items.length > 0);
}
