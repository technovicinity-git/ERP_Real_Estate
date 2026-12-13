// Shared helpers for the root contract tests (test/*.test.ts).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');

export const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
export const readJson = <T>(rel: string): T => JSON.parse(readText(rel)) as T;

/** Rows of the docs/11 §7 "Toolchain versions" table: Tool column → Version column. */
export function pinsFromDocs(): Map<string, string> {
  const section =
    readText('docs/11-CODING-STANDARDS.md').split('## 7. Toolchain versions')[1] ?? '';
  const pins = new Map<string, string>();
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length >= 4 && cells[1] && cells[2] && !cells[1].startsWith('---')) {
      pins.set(cells[1], cells[2]);
    }
  }
  return pins;
}

/** The Version cell of a docs/11 §7 row; throws if the row is missing. */
export function docPin(tool: string): string {
  const value = pinsFromDocs().get(tool);
  if (!value) throw new Error(`docs/11 §7 has no row for "${tool}"`);
  return value;
}

/** The Docker image named in a docs/11 §7 row, e.g. "16 (image `postgres:16.16`)". */
export function docImage(tool: string): string {
  const image = /image `([^`]+)`/.exec(docPin(tool))?.[1];
  if (!image) throw new Error(`docs/11 §7 row "${tool}" names no image`);
  return image;
}

/** "6.0.x" matches 6.0.3; "12.25.1" matches only itself; "10.x" matches 10.16.0. */
export function satisfiesPin(version: string, pin: string): boolean {
  const wanted = pin.split(' ')[0] ?? '';
  return wanted.endsWith('.x') ? version.startsWith(wanted.slice(0, -1)) : version === wanted;
}

/** Parses a dotenv-style file (KEY=value lines; # comments) into a map. */
export function parseEnvFile(rel: string): Map<string, string> {
  const env = new Map<string, string>();
  for (const raw of readText(rel).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) env.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return env;
}
