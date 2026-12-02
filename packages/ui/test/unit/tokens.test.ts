// Design tokens (docs/14 §2): every text/background pair meets WCAG AA in light AND dark —
// 4.5:1 for text, 3:1 for UI boundaries, focus rings and status graphics (WCAG 1.4.3/1.4.11).
// Reads tokens.css itself, so changing a colour there is checked automatically.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { wcagContrast } from 'culori';
import { describe, expect, it } from 'vitest';

import { STATUS_TONES } from '../../src/composites/StatusBadge.js';

const css = readFileSync(path.join(import.meta.dirname, '../../src/styles/tokens.css'), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  const body = css.slice(start, css.indexOf('\n}', start));
  const vars: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    vars[name!] = value!.trim();
  }
  return vars;
}

const light = block(':root');
const dark = { ...light, ...block('.dark') };

function resolve(vars: Record<string, string>, name: string): string {
  let value = vars[name];
  for (let i = 0; i < 5 && value?.startsWith('var('); i++) {
    value = vars[value.slice(6, -1)];
  }
  if (!value) throw new Error(`token --${name} is not defined`);
  return value;
}

const TONES = [
  'success',
  'warning',
  'danger',
  'info',
  ...STATUS_TONES.filter(
    (t) => !['neutral', 'success', 'warning', 'danger', 'info'].includes(t),
  ).map((t) => `status-${t}`),
];

/** [foreground, background, minimum ratio, why] */
function pairs(): [string, string, number, string][] {
  const list: [string, string, number, string][] = [];
  for (const bg of ['background', 'surface', 'surface-muted']) {
    list.push(['foreground', bg, 4.5, 'body text']);
    list.push(['muted-foreground', bg, 4.5, 'secondary text']);
  }
  for (const bg of ['background', 'surface']) {
    list.push(['input', bg, 3, 'form control boundary']);
    list.push(['ring', bg, 3, 'focus indicator']);
    list.push(['primary', bg, 4.5, 'link / primary text']);
  }
  list.push(['primary-foreground', 'primary', 4.5, 'primary button text']);
  list.push(['accent-foreground', 'accent', 4.5, 'hover/active item text']);
  list.push(['popover-foreground', 'popover', 4.5, 'popover text']);
  list.push(['card-foreground', 'card', 4.5, 'card text']);
  list.push(['destructive-foreground', 'destructive', 4.5, 'danger button text']);
  for (const tone of TONES) {
    list.push([`${tone}-foreground`, tone, 4.5, 'text on solid badge/cell']);
    list.push([`${tone}-subtle-foreground`, `${tone}-subtle`, 4.5, 'text on subtle badge']);
    list.push([tone, 'background', 3, 'status graphic on page']);
    list.push([tone, 'surface', 3, 'status graphic on card']);
  }
  return list;
}

describe.each([
  ['light', light],
  ['dark', dark],
] as const)('%s theme', (_mode, vars) => {
  it.each(pairs())('--%s on --%s ≥ %s:1 (%s)', (fg, bg, min) => {
    const ratio = wcagContrast(resolve(vars, fg), resolve(vars, bg));
    expect(ratio).toBeGreaterThanOrEqual(min);
  });
});

describe('token structure', () => {
  it('every badge tone has solid, foreground, subtle and subtle-foreground tokens in both themes', () => {
    for (const vars of [light, dark]) {
      for (const tone of TONES) {
        for (const suffix of ['', '-foreground', '-subtle', '-subtle-foreground']) {
          expect(() => resolve(vars, `${tone}${suffix}`), `--${tone}${suffix}`).not.toThrow();
        }
      }
    }
  });

  it('dark mode overrides every colour token it inherits (no light colour leaks into dark)', () => {
    const darkOwn = block('.dark');
    const colourTokens = Object.entries(light)
      .filter(([, v]) => /^#|^rgb|^oklch/.test(v))
      .map(([k]) => k);
    expect(colourTokens.filter((k) => !(k in darkOwn))).toEqual([]);
  });

  it('compact density shrinks rows 44 → 34px (docs/14 §2.2)', () => {
    expect(light['row-height']).toBe('44px');
    expect(block("[data-density='compact']")['row-height']).toBe('34px');
  });
});
