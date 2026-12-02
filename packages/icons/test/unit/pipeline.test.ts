// Source SVG rules and generated-code freshness (docs/11 §3.5).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { generateIcons, optimizeSvg, validateSvg } from '../../scripts/build-icons.ts';
import { GENERATED_DIR, ICON_NAME, readManifest, SVG_DIR } from '../../scripts/manifest.ts';

const svgFiles = readdirSync(SVG_DIR).filter((f) => f.endsWith('.svg'));

describe('source SVGs (svg/)', () => {
  it('match icons.manifest.json exactly', () => {
    expect(svgFiles.map((f) => f.slice(0, -4)).sort()).toEqual(Object.keys(readManifest()).sort());
  });

  it.each(svgFiles)('%s follows the rules (kebab-case, 24×24, currentColor only)', (file) => {
    const name = file.slice(0, -4);
    expect(name).toMatch(ICON_NAME);
    expect(() => validateSvg(name, readFileSync(path.join(SVG_DIR, file), 'utf8'))).not.toThrow();
  });

  it('keeps the Tabler MIT licence notice next to the artwork', () => {
    const notice = readFileSync(path.join(SVG_DIR, 'LICENSE-tabler.txt'), 'utf8');
    expect(notice).toContain('Tabler Icons');
    expect(notice).toContain('MIT License');
  });
});

describe('validateSvg rejects bad artwork', () => {
  const ok = '<svg viewBox="0 0 24 24" stroke="currentColor" fill="none"><path d="M1 1"/></svg>';
  it.each([
    ['Bad_Name', ok, /kebab-case/],
    ['x', ok.replace('0 0 24 24', '0 0 32 32'), /viewBox/],
    ['x', ok.replace('stroke="currentColor"', 'stroke="#ff0000"'), /hard-coded colours/],
    ['x', ok.replace('fill="none"', 'fill="red"'), /hard-coded colours/],
    ['x', ok.replace('<path', '<path style="color:red"'), /inline style/],
  ])('%s → %s', (name, svg, message) => {
    expect(() => validateSvg(name, svg)).toThrow(message);
  });
});

describe('optimizeSvg', () => {
  const tabler =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="icon"><path stroke="none" d="M0 0h24v24H0z" fill="none" /><path d="M12 5l0 14" /></svg>';
  const out = optimizeSvg(tabler);

  it('keeps the viewBox and the real shapes', () => {
    expect(out).toContain('viewBox="0 0 24 24"');
    expect(out).toMatch(/<path d="M12 5v14"\/>/);
  });

  it('drops sizes, classes, root stroke settings and the invisible bounding box', () => {
    for (const gone of ['width=', 'height=', 'class=', 'stroke-width', 'M0 0h24v24H0z']) {
      expect(out).not.toContain(gone);
    }
  });
});

describe('src/generated/', () => {
  it('is up to date with svg/ (otherwise run `pnpm --filter @nexus/icons icons:build`)', async () => {
    const expected = await generateIcons();
    const onDisk = readdirSync(GENERATED_DIR).sort();
    expect(onDisk).toEqual([...expected.keys()].sort());
    for (const [file, content] of expected) {
      expect(readFileSync(path.join(GENERATED_DIR, file), 'utf8'), file).toBe(content);
    }
  });
});
