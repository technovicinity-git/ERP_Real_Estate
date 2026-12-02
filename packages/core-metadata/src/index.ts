// @nexus/core-metadata — metadata schemas (docs/03), validator, merger. Isomorphic (zod only).
export { type I18nText, I18nTextSchema, type MetadataLocale, resolveText } from './i18n-text.js';
export {
  IconNameFormatSchema,
  type Menu,
  type MenuGroup,
  MenuGroupSchema,
  type MenuItem,
  MenuItemSchema,
  MenuKeySchema,
  MenuPathSchema,
  menuPermission,
  MenuSchema,
  visibleMenu,
} from './menu.js';
