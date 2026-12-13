// packages/stores contract (P0-10 AC, docs/11 §3.4): no server data in stores.
//  - the stores source never fetches or imports the API client / TanStack Query;
//  - Zustand is used only inside packages/stores (every store reviewed in one place);
//  - the ESLint rules that enforce both are present.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import { ROOT } from './helpers.js';

const SKIP = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage', 'storybook-static']);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (SKIP.has(d.name)) return [];
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(d.name) ? [full] : [];
  });
}

const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/');
const storesSrc = walk(path.join(ROOT, 'packages/stores/src'));

describe('packages/stores holds no server data', () => {
  it('finds the store sources (sanity)', () => {
    expect(storesSrc.map(rel)).toContain('packages/stores/src/session.store.ts');
  });

  it.each([
    [/\bfetch\s*\(/, 'fetch('],
    [/\bXMLHttpRequest\b|\bnew WebSocket\b|\bEventSource\b/, 'XHR/WebSocket/EventSource'],
    [/from ['"](@tanstack\/[^'"]+|@nexus\/api-client[^'"]*|axios)['"]/, 'data-layer import'],
  ])('no source file uses %s', (pattern) => {
    const offenders = storesSrc.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map(rel);
    expect(offenders).toEqual([]);
  });

  it('zustand is imported only inside packages/stores', () => {
    const sources = ['apps', 'packages', 'modules', 'plugins']
      .flatMap((d) => {
        try {
          return walk(path.join(ROOT, d));
        } catch {
          return [];
        }
      })
      .filter((f) => !rel(f).startsWith('packages/stores/'));
    const offenders = sources
      .filter((f) => /from ['"]zustand(\/[^'"]*)?['"]/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('ESLint enforces it', async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const rules = async (file: string) =>
      ((await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }).rules ??
      {};

    const stores = await rules('packages/stores/src/x.store.ts');
    const storeImports = JSON.stringify(stores['no-restricted-imports']);
    for (const m of ['@tanstack/*', '@nexus/api-client', 'axios'])
      expect(storeImports).toContain(m);
    expect(storeImports).not.toContain('"zustand"');
    expect(JSON.stringify(stores['no-restricted-globals'])).toContain('fetch');

    for (const file of [
      'apps/erp-web/src/features/x/X.tsx',
      'packages/ui/src/composites/X.tsx',
      'modules/real-estate/src/x.ts',
    ]) {
      expect(JSON.stringify((await rules(file))['no-restricted-imports']), file).toContain(
        '"zustand"',
      );
    }
  });
});
