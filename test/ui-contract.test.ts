// packages/ui contract (P0-08 AC, docs/11 §3.6):
//  - every component has a Storybook story and a test;
//  - no API calls inside the package (lint rule present + source scan).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import { ROOT } from './helpers.js';

const UI = path.join(ROOT, 'packages/ui');
const COMPONENT_DIRS = ['primitives', 'composites', 'layout'];

const pascal = (base: string) =>
  base
    .split('-')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');

const components = COMPONENT_DIRS.flatMap((dir) =>
  readdirSync(path.join(UI, 'src', dir))
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.stories.tsx'))
    .map((f) => ({ dir, file: f, base: f.slice(0, -4), name: pascal(f.slice(0, -4)) })),
);

const testSource = readdirSync(path.join(UI, 'test/unit'))
  .filter((f) => /\.test\.tsx?$/.test(f))
  .map((f) => readFileSync(path.join(UI, 'test/unit', f), 'utf8'))
  .join('\n');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)],
  );
}

describe('packages/ui components', () => {
  it('finds the components (sanity)', () => {
    expect(components.length).toBeGreaterThanOrEqual(25);
  });

  it.each(components)('$dir/$file has a story', ({ dir, base }) => {
    const stories = readdirSync(path.join(UI, 'src', dir));
    expect(stories, `add src/${dir}/${base}.stories.tsx`).toContain(`${base}.stories.tsx`);
  });

  it.each(components)('$dir/$file ($name) has tests', ({ name }) => {
    expect(testSource, `add describe('${name}', …) in packages/ui/test/unit`).toContain(
      `describe('${name}'`,
    );
  });
});

describe('packages/ui makes no API calls', () => {
  const sources = walk(path.join(UI, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));

  it.each([
    [/\bfetch\s*\(/, 'fetch('],
    [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
    [/\bnew WebSocket\b|\bEventSource\b/, 'WebSocket/EventSource'],
    [
      /from ['"](@tanstack\/react-query|@nexus\/api-client|axios|next(\/[^'"]*)?)['"]/,
      'data/router import',
    ],
  ])('no source file uses %s', (pattern) => {
    const offenders = sources
      .filter((f) => pattern.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('ESLint enforces it for packages/ui/src', async () => {
    const config = (await new ESLint({ cwd: ROOT }).calculateConfigForFile(
      'packages/ui/src/composites/Widget.tsx',
    )) as { rules?: Record<string, unknown> };
    const globals = JSON.stringify(config.rules?.['no-restricted-globals']);
    const imports = JSON.stringify(config.rules?.['no-restricted-imports']);
    for (const g of ['fetch', 'XMLHttpRequest']) expect(globals).toContain(g);
    for (const m of ['@tanstack/react-query', '@nexus/api-client', 'lucide-react']) {
      expect(imports).toContain(m);
    }
  });
});
