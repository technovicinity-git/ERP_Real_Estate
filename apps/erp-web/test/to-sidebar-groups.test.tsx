import type { Menu } from '@nexus/core-metadata';
import { describe, expect, it } from 'vitest';

import { isActivePath, toNavGroup, toSidebarGroups } from '../src/features/shell/to-sidebar-groups';

const menu: Menu = {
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
      ],
    },
    {
      key: 're',
      label: { en: 'Real estate', bn: 'রিয়েল এস্টেট' },
      items: [
        {
          key: 're.units',
          label: { en: 'Units', bn: 'ইউনিট' },
          icon: 'unit',
          path: '/real-estate/units',
        },
        { key: 're.sales', label: { en: 'Sales' }, path: '/real-estate/sales' },
      ],
    },
  ],
};

describe('isActivePath', () => {
  it.each([
    ['/', '/', true],
    ['/', '/real-estate/units', false],
    ['/real-estate/units', '/real-estate/units', true],
    ['/real-estate/units', '/real-estate/units/42', true],
    ['/real-estate/units', '/real-estate/units-archive', false],
    ['/real-estate/units', '/real-estate', false],
  ])('%s on %s → %s', (item, pathname, expected) => {
    expect(isActivePath(item, pathname)).toBe(expected);
  });
});

describe('toSidebarGroups', () => {
  it('maps groups and items with English labels, hrefs and icons', () => {
    const groups = toSidebarGroups(menu, 'en', '/');
    expect(groups.map((g) => g.label)).toEqual(['Home', 'Real estate']);
    expect(groups[1]!.items.map((i) => [i.id, i.label, i.href])).toEqual([
      ['re.units', 'Units', '/real-estate/units'],
      ['re.sales', 'Sales', '/real-estate/sales'],
    ]);
    expect(groups[1]!.items[0]!.icon).toBeTruthy();
    expect(groups[1]!.items[1]!.icon).toBeUndefined();
  });

  it('uses Bangla labels, falling back to English where missing', () => {
    const groups = toSidebarGroups(menu, 'bn', '/');
    expect(groups[1]!.label).toBe('রিয়েল এস্টেট');
    expect(groups[1]!.items.map((i) => i.label)).toEqual(['ইউনিট', 'Sales']);
  });

  it('marks exactly the item for the current page (and its sub-pages) active', () => {
    const active = (pathname: string) =>
      toSidebarGroups(menu, 'en', pathname)
        .flatMap((g) => g.items)
        .filter((i) => i.active)
        .map((i) => i.id);
    expect(active('/')).toEqual(['home.dashboard']);
    expect(active('/real-estate/units/42')).toEqual(['re.units']);
    expect(active('/nowhere')).toEqual([]);
  });
});

describe('toNavGroup (favorites / recent)', () => {
  it('maps entries, never marks them active, and is null when empty', () => {
    const group = toNavGroup(
      'favorites',
      'Favorites',
      [{ href: '/real-estate/units', label: { en: 'Units', bn: 'ইউনিট' }, icon: 'unit' }],
      'bn',
    );
    expect(group).toMatchObject({ id: 'favorites', label: 'Favorites' });
    expect(group!.items[0]).toMatchObject({
      id: 'favorites:/real-estate/units',
      label: 'ইউনিট',
      href: '/real-estate/units',
    });
    expect(group!.items[0]!.active).toBeUndefined();
    expect(toNavGroup('recent', 'Recent', [], 'en')).toBeNull();
  });
});
