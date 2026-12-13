// Client branding (P0-12, 14 §2): any brand colour becomes tokens that pass the same AA
// pairs as tokens.test.ts, in light and dark. culori (dev-only) cross-checks our maths.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { wcagContrast } from 'culori';
import { describe, expect, it } from 'vitest';

import {
  BRAND_SURFACES,
  brandCss,
  brandTokens,
  contrastRatio,
  parseHex,
  toHex,
} from '../../src/lib/brand.js';

const css = readFileSync(path.join(import.meta.dirname, '../../src/styles/tokens.css'), 'utf8');
const tokenValue = (selector: string, name: string) => {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('\n}', start));
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- unit test, token names are literals
  return new RegExp(`--${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
};

describe('contrast maths', () => {
  it.each([
    ['#000000', '#ffffff', 21],
    ['#ffffff', '#ffffff', 1],
    ['#777777', '#ffffff', 4.48],
    ['#0e7490', '#ffffff', 5.36],
  ])('contrastRatio(%s, %s) ≈ %d (WCAG reference values)', (a, b, expected) => {
    expect(contrastRatio(a, b)).toBeCloseTo(expected, 1);
  });

  it('agrees with culori on many colours', () => {
    for (const hex of ['#4338ca', '#facc15', '#be123c', '#15803d', '#0a0a0a', '#a5b4fc']) {
      expect(contrastRatio(hex, '#171717')).toBeCloseTo(wcagContrast(hex, '#171717'), 5);
    }
  });

  it('parses #rgb and #rrggbb, rejects anything else', () => {
    expect(toHex(parseHex('#0E7')!)).toBe('#00ee77');
    expect(toHex(parseHex('0e7490')!)).toBe('#0e7490');
    for (const bad of ['', 'red', '#12', '#1234567', 'rgb(0,0,0)', '#ggg']) {
      expect(parseHex(bad)).toBeNull();
    }
  });
});

describe('brandTokens', () => {
  it('BRAND_SURFACES match tokens.css (the colours the brand must contrast with)', () => {
    expect(tokenValue(':root', 'background')).toBe(BRAND_SURFACES.light.background);
    expect(tokenValue(':root', 'surface')).toBe(BRAND_SURFACES.light.surface);
    expect(tokenValue('.dark', 'background')).toBe(BRAND_SURFACES.dark.background);
    expect(tokenValue('.dark', 'surface')).toBe(BRAND_SURFACES.dark.surface);
  });

  it('returns null for an invalid colour (defaults stay)', () => {
    expect(brandTokens('teal')).toBeNull();
  });

  it('keeps a colour that already passes (light) unchanged', () => {
    expect(brandTokens('#0e7490')!.light.primary).toBe('#0e7490');
  });

  it('darkens a light brand colour that fails on white (yellow) until it passes', () => {
    const t = brandTokens('#facc15')!;
    expect(contrastRatio('#facc15', '#ffffff')).toBeLessThan(4.5);
    expect(t.light.primary).not.toBe('#facc15');
    expect(contrastRatio(t.light.primary, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  const BRANDS = [
    '#0e7490',
    '#facc15',
    '#ffffff',
    '#000000',
    '#ff0000',
    '#00ff00',
    '#0000ff',
    '#be123c',
    '#15803d',
    '#7c3aed',
    '#f97316',
    '#64748b',
    '#06b6d4',
    '#a3e635',
    '#1e3a8a',
    '#ec4899',
  ];

  describe.each(['light', 'dark'] as const)('%s mode', (mode) => {
    const { background, surface } = BRAND_SURFACES[mode];
    it.each(BRANDS)('%s → every AA pair passes', (brand) => {
      const t = brandTokens(brand)![mode];
      for (const bg of [background, surface]) {
        expect(contrastRatio(t.primary, bg), `primary on ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.ring, bg), `ring on ${bg}`).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(t.primaryForeground, t.primary)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.accentForeground, t.accent)).toBeGreaterThanOrEqual(4.5);
      for (const v of Object.values(t)) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  it('keeps the hue: a teal brand stays teal-ish in dark mode', () => {
    const [r, g, b] = parseHex(brandTokens('#0e7490')!.dark.primary)!;
    expect(b).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(r);
  });
});

describe('brandCss', () => {
  it('overrides only primary/accent/ring, with selectors that out-rank tokens.css', () => {
    const out = brandCss(brandTokens('#0e7490')!);
    expect(out.startsWith(':root:root{')).toBe(true);
    expect(out).toContain(':root.dark{');
    const names = [...out.matchAll(/--([\w-]+):/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(['primary', 'primary-foreground', 'ring', 'accent', 'accent-foreground']),
    );
    expect(out).not.toMatch(/[<>]/); // safe to inline in <style>
  });
});
