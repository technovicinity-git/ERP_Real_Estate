// `@nexus/icons/registry` — icons by name, for metadata (menus, dashboard widgets,
// statuses reference icons as strings, docs/11 §3.5). A separate entry point: importing
// it bundles every icon, so screens that know their icons import them by name from
// `@nexus/icons` instead.
import { createElement } from 'react';

import type { IconName } from './generated/names.js';
import { generatedRegistry } from './generated/registry.js';
import type { IconProps } from './Icon.js';

export { ICON_NAMES, type IconName } from './generated/names.js';

export const iconRegistry = generatedRegistry;

/** Shown when metadata names an icon that does not exist. */
export const FALLBACK_ICON: IconName = 'help';

export function isIconName(value: unknown): value is IconName {
  return typeof value === 'string' && Object.hasOwn(iconRegistry, value);
}

export type DynamicIconProps = IconProps & {
  /** Icon name from metadata, e.g. "building". Unknown names render the fallback icon. */
  name: string;
};

/** Renders an icon by name. Never throws: a bad name from a config package shows `help`. */
export function DynamicIcon({ name, ...props }: DynamicIconProps) {
  if (isIconName(name)) return createElement(iconRegistry[name], props);
  if (process.env['NODE_ENV'] !== 'production') {
    console.warn(`[@nexus/icons] Unknown icon "${name}" — showing "${FALLBACK_ICON}" instead`);
  }
  return createElement(iconRegistry[FALLBACK_ICON], props);
}
