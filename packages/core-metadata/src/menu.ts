// Menu metadata (docs/03 §2 `Menu`): the navigation tree of the runtime app.
// Two levels — groups (a module or area) of items (a screen) — the shape the sidebar shows.
// Visibility is a permission per item, `menu.<item key>` (docs/09 §2.1); never role names.
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';

/** Dotted snake case, e.g. `re.units`, `acc.vouchers`. */
export const MenuKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/, 'Use dotted snake_case, e.g. "re.units"');

/** Icon names are kebab case; existence is checked against @nexus/icons where it renders. */
export const IconNameFormatSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'Use a kebab-case icon name, e.g. "money-receipt"');

/** App route: absolute, no scheme/host, no `..`, no trailing slash (except "/"). */
export const MenuPathSchema = z
  .string()
  .regex(
    /^\/(?:[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*)?$/,
    'Use an app route like "/real-estate/units"',
  );

export const MenuItemSchema = z.object({
  key: MenuKeySchema,
  label: I18nTextSchema,
  icon: IconNameFormatSchema.optional(),
  path: MenuPathSchema,
});
export type MenuItem = z.infer<typeof MenuItemSchema>;

export const MenuGroupSchema = z.object({
  key: MenuKeySchema,
  label: I18nTextSchema,
  /** Position among groups (lower first); modules contribute groups in load order otherwise. */
  order: z.number().int().min(0).max(1000).optional(),
  items: z.array(MenuItemSchema).min(1),
});
export type MenuGroup = z.infer<typeof MenuGroupSchema>;

export const MenuSchema = z
  .object({
    key: MenuKeySchema,
    groups: z.array(MenuGroupSchema),
  })
  .superRefine((menu, ctx) => {
    // Keys are permission and overlay targets: they must be unique across the whole menu.
    const seen = new Set<string>();
    menu.groups.forEach((group, g) => {
      const check = (key: string, path: (string | number)[]) => {
        if (seen.has(key))
          ctx.addIssue({ code: 'custom', message: `Duplicate menu key "${key}"`, path });
        seen.add(key);
      };
      check(group.key, ['groups', g, 'key']);
      group.items.forEach((item, i) => check(item.key, ['groups', g, 'items', i, 'key']));
    });
  });
export type Menu = z.infer<typeof MenuSchema>;

/** The permission that shows a menu item (docs/09 §2.1). */
export function menuPermission(itemKey: string): string {
  return `menu.${itemKey}`;
}

/** The menu this user may see: items they hold `menu.<key>` for; empty groups dropped. */
export function visibleMenu(menu: Menu, can: (permission: string) => boolean): Menu {
  return {
    ...menu,
    groups: menu.groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => can(menuPermission(item.key))),
      }))
      .filter((group) => group.items.length > 0),
  };
}
