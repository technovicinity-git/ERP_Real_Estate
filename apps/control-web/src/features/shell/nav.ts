// The console's navigation. Each item names the permission key that opens it (none = every
// signed-in vendor user); groups without a visible item disappear. Instances, subscriptions and
// licenses open from a client; monitoring and releases are P3-14.
import type { MessageKey } from '@nexus/i18n';

export interface NavItem {
  id:
    | 'overview'
    | 'clients'
    | 'catalog'
    | 'monitoring'
    | 'alerts'
    | 'support'
    | 'releases'
    | 'security';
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
      {
        id: 'monitoring',
        label: 'cp.nav.monitoring',
        href: '/monitoring',
        permission: 'cp.monitoring.read',
      },
      { id: 'alerts', label: 'cp.nav.alerts', href: '/alerts', permission: 'cp.monitoring.read' },
      { id: 'support', label: 'cp.nav.support', href: '/support', permission: 'cp.support.read' },
      {
        id: 'releases',
        label: 'cp.nav.releases',
        href: '/releases',
        permission: 'cp.release.read',
      },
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
