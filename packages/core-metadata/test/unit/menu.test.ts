import { describe, expect, it } from 'vitest';

import { resolveText } from '../../src/i18n-text.js';
import { type Menu, menuPermission, MenuSchema, visibleMenu } from '../../src/menu.js';

const menu: Menu = {
  key: 'main',
  groups: [
    {
      key: 'home',
      label: { en: 'Home', bn: 'হোম' },
      items: [{ key: 'home.dashboard', label: { en: 'Dashboard' }, icon: 'dashboard', path: '/' }],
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
        {
          key: 're.sales',
          label: { en: 'Sales' },
          icon: 'money-receipt',
          path: '/real-estate/sales',
        },
      ],
    },
  ],
};

/** A copy of the valid menu with one change applied. */
function variant(change: (m: Menu) => void): unknown {
  const copy = structuredClone(menu);
  change(copy);
  return copy;
}

describe('MenuSchema', () => {
  it('accepts a valid two-level menu', () => {
    expect(MenuSchema.parse(menu)).toEqual(menu);
  });

  it.each([
    ['a duplicate item key', (m: Menu) => (m.groups[1]!.items[1]!.key = 're.units')],
    ['an item key equal to a group key', (m: Menu) => (m.groups[1]!.items[0]!.key = 'home')],
    ['a non-snake key', (m: Menu) => (m.groups[1]!.items[0]!.key = 'Re-Units')],
    ['a relative path', (m: Menu) => (m.groups[1]!.items[0]!.path = 'real-estate/units')],
    ['an external URL', (m: Menu) => (m.groups[1]!.items[0]!.path = 'https://evil.test/')],
    ['a path with ..', (m: Menu) => (m.groups[1]!.items[0]!.path = '/a/../b')],
    ['a trailing slash', (m: Menu) => (m.groups[1]!.items[0]!.path = '/real-estate/')],
    ['an empty English label', (m: Menu) => (m.groups[1]!.label.en = '  ')],
    ['a bad icon name', (m: Menu) => (m.groups[1]!.items[0]!.icon = 'Building Icon')],
    ['an empty group', (m: Menu) => (m.groups[1]!.items = [])],
  ])('rejects %s', (_label, change) => {
    expect(MenuSchema.safeParse(variant(change)).success).toBe(false);
  });

  it('reports a duplicate key at its path', () => {
    const result = MenuSchema.safeParse(variant((m) => (m.groups[1]!.items[1]!.key = 're.units')));
    expect(result.error?.issues[0]).toMatchObject({
      message: 'Duplicate menu key "re.units"',
      path: ['groups', 1, 'items', 1, 'key'],
    });
  });
});

describe('resolveText', () => {
  it('uses Bangla when present, else falls back to English', () => {
    expect(resolveText({ en: 'Units', bn: 'ইউনিট' }, 'bn')).toBe('ইউনিট');
    expect(resolveText({ en: 'Sales' }, 'bn')).toBe('Sales');
    expect(resolveText({ en: 'Units', bn: 'ইউনিট' }, 'en')).toBe('Units');
  });
});

describe('visibleMenu', () => {
  it('keeps items whose menu.<key> permission is held and drops empty groups', () => {
    const can = (p: string) => p === menuPermission('re.units');
    const visible = visibleMenu(menu, can);
    expect(visible.groups.map((g) => g.key)).toEqual(['re']);
    expect(visible.groups[0]!.items.map((i) => i.key)).toEqual(['re.units']);
  });

  it('menuPermission follows docs/09 §2.1', () => {
    expect(menuPermission('re.units')).toBe('menu.re.units');
  });

  it('everything allowed → unchanged', () => {
    expect(visibleMenu(menu, () => true)).toEqual(menu);
  });
});
