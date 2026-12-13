// AC (P0-07): importing one icon bundles only that icon. Bundles the package the way an
// app would (esbuild, production mode, minified, React external) and inspects the output.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

import { optimizeSvg } from '../../scripts/build-icons.ts';
import { PACKAGE_DIR, readManifest, SVG_DIR } from '../../scripts/manifest.ts';

const ICON_NAMES = Object.keys(readManifest());

/**
 * An icon's signature: each of its path `d` values, quoted exactly as they appear in the
 * bundled JS (`"M3 21h18…"`). Whole quoted values — not fragments — so a shape that is a
 * prefix of another icon's longer path does not count as a match.
 */
function signature(name: string): string[] {
  const svg = optimizeSvg(readFileSync(path.join(SVG_DIR, `${name}.svg`), 'utf8'));
  const values = [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => `"${m[1]}"`);
  if (values.length === 0) throw new Error(`${name} has no path data to recognise it by`);
  return values;
}

const isIn = (code: string, name: string) => signature(name).every((v) => code.includes(v));

async function bundle(entry: string): Promise<string> {
  const result = await build({
    stdin: { contents: entry, resolveDir: PACKAGE_DIR, loader: 'ts' },
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    external: ['react', 'react/jsx-runtime'],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  });
  return result.outputFiles[0]!.text;
}

describe('tree-shaking', () => {
  it('declares the package side-effect free', () => {
    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')) as {
      sideEffects?: unknown;
    };
    expect(pkg.sideEffects).toBe(false);
  });

  it('no icon is recognisable inside another (so the checks below are meaningful)', () => {
    const overlaps = ICON_NAMES.flatMap((a) => {
      const aCode = signature(a).join(' ');
      return ICON_NAMES.filter((b) => b !== a && isIn(aCode, b)).map((b) => `${b} ⊂ ${a}`);
    });
    expect(overlaps).toEqual([]);
  });

  it('importing BuildingIcon bundles only Building', async () => {
    const code = await bundle(
      `import { BuildingIcon } from './src/index.ts'; export { BuildingIcon };`,
    );
    expect(isIn(code, 'building')).toBe(true);
    expect(ICON_NAMES.filter((n) => n !== 'building' && isIn(code, n))).toEqual([]);
    expect(code.length).toBeLessThan(2_000);
  });

  it('the registry entry point does include every icon (the check can tell the difference)', async () => {
    const code = await bundle(`export { DynamicIcon } from './src/registry.tsx';`);
    expect(ICON_NAMES.filter((n) => !isIn(code, n))).toEqual([]);
  });
});
