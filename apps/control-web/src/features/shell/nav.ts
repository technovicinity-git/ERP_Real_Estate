// The console's navigation. Each item names the permission key that opens it (none = every
// signed-in vendor user); groups without a visible item disappear. P3-02 onwards add clients,
// instances, catalog, subscriptions, licenses, packages, releases, monitoring, support.
import type { MessageKey } from '@nexus/i18n';

export interface NavItem {
  id: 'overview' | 'security';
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
    items: [{ id: 'overview', label: 'cp.nav.overview', href: '/' }],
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
