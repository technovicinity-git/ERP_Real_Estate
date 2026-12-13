// Shared by the icon scripts and tests: paths and the icon list from icons.manifest.json.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const PACKAGE_DIR = path.resolve(import.meta.dirname, '..');
export const SVG_DIR = path.join(PACKAGE_DIR, 'svg');
export const GENERATED_DIR = path.join(PACKAGE_DIR, 'src', 'generated');
export const MANIFEST_FILE = path.join(PACKAGE_DIR, 'icons.manifest.json');

/** kebab-case: `money-receipt`, `chevron-up`. */
export const ICON_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Our icon name → Tabler outline icon name. */
export function readManifest(): Record<string, string> {
  const manifest = JSON.parse(readFileSync(MANIFEST_FILE, 'utf8')) as {
    icons: Record<string, string>;
  };
  for (const name of Object.keys(manifest.icons)) {
    if (!ICON_NAME.test(name)) throw new Error(`Icon name "${name}" is not kebab-case`);
  }
  return manifest.icons;
}

/** `money-receipt` → `MoneyReceiptIcon`. */
export function componentName(name: string): string {
  return `${name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')}Icon`;
}
