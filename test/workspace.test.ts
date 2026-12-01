// Workspace contract tests (P0-01). They keep the monorepo scaffold in sync with the
// docs that define it: AGENTS.md §4 (repository map) and docs/11-CODING-STANDARDS.md
// §1 + §7 (standards and pinned toolchain versions).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const GROUPS = ['apps', 'packages', 'modules'] as const;
type Group = (typeof GROUPS)[number];

type PackageJson = {
  name?: string;
  private?: boolean;
  type?: string;
  packageManager?: string;
  engines?: Record<string, string>;
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const readJson = <T>(rel: string): T => JSON.parse(readText(rel)) as T;

/** Folders listed under apps/, packages/ and modules/ in the AGENTS.md §4 code block. */
function repoMapFromAgents(): Record<Group, string[]> {
  const section = readText('AGENTS.md').split('## 4. Repository map')[1] ?? '';
  const block = section.split('```')[1] ?? '';
  const map: Record<Group, string[]> = { apps: [], packages: [], modules: [] };
  let current: Group | null = null;
  for (const line of block.split('\n')) {
    const header = /^([a-z-]+)\/(\s|$)/.exec(line);
    if (header) {
      const name = header[1] as Group;
      current = GROUPS.includes(name) ? name : null;
      continue;
    }
    if (!current || !/^\s+\S/.test(line)) continue;
    // Folder names come before the description, which is separated by 2+ spaces.
    const names = (line.trim().split(/\s{2,}/)[0] ?? '')
      .split(' ')
      .filter((t) => t.endsWith('/'))
      .map((t) => t.slice(0, -1));
    map[current].push(...names);
  }
  return map;
}

/** Workspace packages that actually exist on disk. */
function packagesOnDisk(group: Group): string[] {
  const dir = join(ROOT, group);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'package.json')))
    .map((d) => d.name);
}

/** Version pins from the docs/11 §7 table, keyed by the "Tool" column. */
function pinsFromDocs(): Map<string, string> {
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

/** "6.0.x" matches 6.0.3; "12.25.1" matches only itself; "10.x" matches 10.16.0. */
function satisfiesPin(version: string, pin: string): boolean {
  const wanted = pin.split(' ')[0] ?? '';
  return wanted.endsWith('.x') ? version.startsWith(wanted.slice(0, -1)) : version === wanted;
}

describe('repository layout (AGENTS.md §4)', () => {
  const map = repoMapFromAgents();

  it('parses a non-empty repository map', () => {
    for (const group of GROUPS) expect(map[group].length).toBeGreaterThan(0);
  });

  it.each(GROUPS)('%s/ contains exactly the packages listed in AGENTS.md', (group) => {
    expect(packagesOnDisk(group).sort()).toEqual([...map[group]].sort());
  });

  it('keeps plugins/ outside the pnpm workspace', () => {
    expect(existsSync(join(ROOT, 'plugins', 'README.md'))).toBe(true);
    expect(readText('pnpm-workspace.yaml')).not.toMatch(/^\s*-\s*plugins/m);
  });

  it('keeps CLAUDE.md identical to AGENTS.md', () => {
    expect(readText('CLAUDE.md')).toBe(readText('AGENTS.md'));
  });
});

describe('workspace package conventions (docs/11 §2.1)', () => {
  const all = GROUPS.flatMap((group) => packagesOnDisk(group).map((dir) => ({ group, dir })));
  const REQUIRED_SCRIPTS = ['build', 'typecheck', 'lint', 'test', 'clean'];

  it.each(all)('$group/$dir follows the conventions', ({ group, dir }) => {
    const base = `${group}/${dir}`;
    const pkg = readJson<PackageJson>(`${base}/package.json`);
    const expectedName = group === 'modules' ? `@nexus/module-${dir}` : `@nexus/${dir}`;

    expect(pkg.name).toBe(expectedName);
    expect(pkg.private).toBe(true);
    expect(pkg.type).toBe('module');
    expect(Object.keys(pkg.scripts ?? {})).toEqual(expect.arrayContaining(REQUIRED_SCRIPTS));
    expect(readJson<{ extends?: string }>(`${base}/tsconfig.json`).extends).toBe(
      '../../tsconfig.base.json',
    );
    expect(existsSync(join(ROOT, base, 'src', 'index.ts'))).toBe(true);
  });

  it('has unique package names', () => {
    const names = all.map(
      ({ group, dir }) => readJson<PackageJson>(`${group}/${dir}/package.json`).name,
    );
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('toolchain pins (docs/11 §7)', () => {
  const pins = pinsFromDocs();
  const rootPkg = readJson<PackageJson>('package.json');
  const dev = rootPkg.devDependencies ?? {};
  const pin = (tool: string): string => {
    const value = pins.get(tool);
    if (!value) throw new Error(`docs/11 §7 has no row for "${tool}"`);
    return value;
  };

  it('pins Node via .nvmrc and engines', () => {
    const nvmrc = readText('.nvmrc').trim();
    expect(satisfiesPin(nvmrc, pin('Node.js'))).toBe(true);
    const nextMajor = Number(nvmrc.split('.')[0]) + 1;
    expect(rootPkg.engines?.node).toBe(`>=${nvmrc} <${nextMajor}`);
  });

  it('pins pnpm via packageManager and engines', () => {
    expect(rootPkg.packageManager).toBe(`pnpm@${pin('pnpm')}`);
    expect(rootPkg.engines?.pnpm).toBe(pin('pnpm'));
  });

  it('uses exact versions for every root dev dependency', () => {
    for (const [name, version] of Object.entries(dev)) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it.each([
    ['turbo', 'Turborepo'],
    ['typescript', 'TypeScript'],
    ['prettier', 'Prettier'],
    ['vitest', 'Vitest'],
  ])('%s matches the "%s" row', (dep, tool) => {
    expect(satisfiesPin(dev[dep] ?? '', pin(tool))).toBe(true);
  });

  it('eslint and typescript-eslint match the "ESLint / typescript-eslint" row', () => {
    const [eslintPin = '', tsEslintPin = ''] = pin('ESLint / typescript-eslint').split(' / ');
    expect(satisfiesPin(dev['eslint'] ?? '', eslintPin)).toBe(true);
    expect(satisfiesPin(dev['typescript-eslint'] ?? '', tsEslintPin)).toBe(true);
  });
});

describe('TypeScript base config (docs/11 §1)', () => {
  const { compilerOptions } = readJson<{ compilerOptions: Record<string, unknown> }>(
    'tsconfig.base.json',
  );

  it('enables strict and noUncheckedIndexedAccess', () => {
    expect(compilerOptions['strict']).toBe(true);
    expect(compilerOptions['noUncheckedIndexedAccess']).toBe(true);
  });
});

describe('shared ESLint config (docs/11 §1, AGENTS.md §2)', () => {
  it('reports any, floating promises and lucide-react imports', async () => {
    const eslint = new ESLint({ cwd: ROOT, ignore: false });
    const [result] = await eslint.lintFiles(['test/fixtures/lint-probe.ts']);
    const ruleIds = new Set(result?.messages.map((m) => m.ruleId));

    expect(result?.messages.filter((m) => m.fatal)).toEqual([]);
    expect(ruleIds).toContain('@typescript-eslint/no-explicit-any');
    expect(ruleIds).toContain('@typescript-eslint/no-floating-promises');
    expect(ruleIds).toContain('no-restricted-imports');
  });
});
