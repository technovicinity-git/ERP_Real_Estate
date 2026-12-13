'use client';
// The menu item for the current URL (exact path), as a favorites/recent entry.
import type { Menu } from '@nexus/core-metadata';
import type { NavEntry } from '@nexus/stores';
import { usePathname } from 'next/navigation';
import { useMemo } from 'react';

import { useShellData } from './use-shell-data';

export function findMenuEntry(menu: Menu, pathname: string): NavEntry | null {
  for (const group of menu.groups) {
    const item = group.items.find((i) => i.path === pathname);
    if (item) {
      return {
        href: item.path,
        label: item.label,
        ...(item.icon ? { icon: item.icon } : {}),
      };
    }
  }
  return null;
}

export function useCurrentPage(): NavEntry | null {
  const pathname = usePathname();
  const { menu } = useShellData();
  return useMemo(() => findMenuEntry(menu, pathname), [menu, pathname]);
}
