// Menu metadata → Sidebar groups: labels in the current language, icons by name, and the
// active item for the current path.
import { type Menu, type MetadataLocale, resolveText } from '@nexus/core-metadata';
import { DynamicIcon } from '@nexus/icons/registry';
import type { SidebarGroup } from '@nexus/ui';

/** "/" matches only itself; other items also match their sub-pages ("/x" ↔ "/x/1"). */
export function isActivePath(itemPath: string, pathname: string): boolean {
  if (itemPath === '/') return pathname === '/';
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}

export function toSidebarGroups(
  menu: Menu,
  locale: MetadataLocale,
  pathname: string,
): SidebarGroup[] {
  return menu.groups.map((group) => ({
    id: group.key,
    label: resolveText(group.label, locale),
    items: group.items.map((item) => ({
      id: item.key,
      label: resolveText(item.label, locale),
      href: item.path,
      icon: item.icon ? <DynamicIcon name={item.icon} size={20} /> : undefined,
      active: isActivePath(item.path, pathname),
    })),
  }));
}
