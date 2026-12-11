// Workspace contract tests (P0-01). They keep the monorepo scaffold in sync with the
// docs that define it: AGENTS.md §4 (repository map) and docs/11-CODING-STANDARDS.md
// §1 + §7 (standards and pinned toolchain versions).
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import { pinsFromDocs, readJson, readText, ROOT, satisfiesPin } from './helpers.js';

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
    // Libraries expose src/index.ts; apps only need src/ (a Next.js app has no index).
    const entry = group === 'apps' ? join(ROOT, base, 'src') : join(ROOT, base, 'src', 'index.ts');
    expect(existsSync(entry), entry).toBe(true);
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
    // Type-aware linting builds a TypeScript program of the workspace: slow while the rest of
    // `pnpm test` runs in parallel, so this one test gets more time than the default 30 s.
  }, 120_000);

  it('bans inline <svg> in apps and modules, but not in the design-system packages', async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const svgBan = async (file: string) => {
      const config = (await eslint.calculateConfigForFile(file)) as {
        rules?: Record<string, unknown>;
      };
      return JSON.stringify(config.rules?.['no-restricted-syntax'] ?? '').includes(
        "name.name='svg'",
      );
    };
    expect(await svgBan('apps/erp-web/src/features/x/Widget.tsx')).toBe(true);
    expect(await svgBan('modules/real-estate/src/ui/UnitCard.tsx')).toBe(true);
    expect(await svgBan('packages/icons/src/Icon.tsx')).toBe(false);
    expect(await svgBan('packages/ui/src/primitives/button.tsx')).toBe(false);
  });
});
