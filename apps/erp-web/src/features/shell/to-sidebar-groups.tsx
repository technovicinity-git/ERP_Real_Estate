// Menu metadata → Sidebar groups: labels in the current language, icons by name, and the
// active item for the current path.
import { type Menu, type MetadataLocale, resolveText } from '@nexus/core-metadata';
import { DynamicIcon } from '@nexus/icons/registry';
import type { NavEntry } from '@nexus/stores';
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

/**
 * Favorites / Recent as a sidebar group (14 §3.1). Never marked active: the module group
 * already marks the current page, and one aria-current="page" per page is enough.
 */
export function toNavGroup(
  id: string,
  label: string,
  entries: readonly NavEntry[],
  locale: MetadataLocale,
): SidebarGroup | null {
  if (entries.length === 0) return null;
  return {
    id,
    label,
    items: entries.map((e) => ({
      id: `${id}:${e.href}`,
      label: resolveText(e.label, locale),
      href: e.href,
      icon: e.icon ? <DynamicIcon name={e.icon} size={20} /> : undefined,
    })),
  };
}
