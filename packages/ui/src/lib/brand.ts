// Client branding (14 §2): a client's primary colour becomes the --primary / --accent /
// --ring tokens for light and dark, adjusted until every pair the token test checks passes
// WCAG AA (test/unit/tokens.test.ts):
//   primary on background and surface ≥ 4.5 (links, primary text; ring uses it ≥ 3),
//   primary-foreground on primary ≥ 4.5 (button text),
//   accent-foreground on accent ≥ 4.5 (hover / active item).
// Lightness is adjusted in OKLCH so the hue stays recognisably the client's.
// Pure functions, no dependencies — safe on the server.

export interface BrandModeTokens {
  primary: string;
  primaryForeground: string;
  ring: string;
  accent: string;
  accentForeground: string;
}

export interface BrandTokens {
  light: BrandModeTokens;
  dark: BrandModeTokens;
}

/** The page colours the brand must contrast with (= tokens.css; a test keeps them equal). */
export const BRAND_SURFACES = {
  light: { background: '#ffffff', surface: '#ffffff' },
  dark: { background: '#0a0a0a', surface: '#171717' },
} as const;

const AA_TEXT = 4.5;
const STEP = 0.01;

type Rgb = [number, number, number];
type Oklch = { l: number; c: number; h: number };

/** "#0e7490" / "#0E7" → [0..1, 0..1, 0..1]; anything else → null. */
export function parseHex(value: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m?.[1]) return null;
  const hex =
    m[1].length === 3
      ? m[1]
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : m[1];
  const n = Number.parseInt(hex, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function toHex([r, g, b]: Rgb): string {
  const channel = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** WCAG 2.x relative luminance. */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two hex colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) throw new Error(`Not a hex colour: ${!ra ? a : b}`);
  const [hi, lo] = [luminance(ra), luminance(rb)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// sRGB ⇄ OKLab ⇄ OKLCH (Björn Ottosson's reference matrices).
function toOklch(rgb: Rgb): Oklch {
  const [r, g, b] = rgb.map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) };
}

function fromOklch({ l: L, c, h }: Oklch): Rgb {
  const A = c * Math.cos(h);
  const B = c * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const oklchHex = (o: Oklch) => toHex(fromOklch({ ...o, l: Math.min(1, Math.max(0, o.l)) }));

/**
 * Moves lightness (darker or lighter) from `start` until `ok(hex)` holds. Always ends: at
 * L = 0 / 1 the colour is black / white, which passes against the opposite surfaces.
 */
function adjust(start: Oklch, direction: -1 | 1, ok: (hex: string) => boolean): string {
  let o = { ...start };
  for (let i = 0; i <= 1 / STEP + 1; i++) {
    const hex = oklchHex(o);
    if (ok(hex)) return hex;
    o = { ...o, l: o.l + direction * STEP };
  }
  return direction < 0 ? '#000000' : '#ffffff';
}

function modeTokens(base: Oklch, mode: 'light' | 'dark'): BrandModeTokens {
  const { background, surface } = BRAND_SURFACES[mode];
  const direction = mode === 'light' ? -1 : 1; // light: darken; dark: lighten
  const passesOnPage = (hex: string) =>
    contrastRatio(hex, background) >= AA_TEXT && contrastRatio(hex, surface) >= AA_TEXT;

  const primary = adjust(base, direction, passesOnPage);
  // Button text: the page colour of this mode contrasts by construction; take the better.
  const primaryForeground = [background, '#ffffff', '#0a0a0a'].reduce((best, c) =>
    contrastRatio(c, primary) > contrastRatio(best, primary) ? c : best,
  );

  // Accent: a quiet tint of the hue for hover/active rows; its text a deep/pale shade.
  const tint = Math.min(base.c, 0.04);
  const accent = oklchHex(
    mode === 'light' ? { l: 0.96, c: tint, h: base.h } : { l: 0.27, c: tint * 1.5, h: base.h },
  );
  const accentForeground = adjust(
    mode === 'light'
      ? { l: 0.38, c: Math.min(base.c, 0.12), h: base.h }
      : { l: 0.9, c: Math.min(base.c, 0.06), h: base.h },
    direction,
    (hex) => contrastRatio(hex, accent) >= AA_TEXT,
  );

  return { primary, primaryForeground, ring: primary, accent, accentForeground };
}

/** Brand colour → AA-safe tokens for light and dark; null for an invalid colour. */
export function brandTokens(primaryColor: string): BrandTokens | null {
  const rgb = parseHex(primaryColor);
  if (!rgb) return null;
  const base = toOklch(rgb);
  return { light: modeTokens(base, 'light'), dark: modeTokens(base, 'dark') };
}

/**
 * CSS that overrides the default tokens. `:root:root` / `:root.dark` out-rank the
 * `:root` / `.dark` rules of tokens.css wherever this <style> lands in the document.
 */
export function brandCss(tokens: BrandTokens): string {
  const block = (t: BrandModeTokens) =>
    `--primary:${t.primary};--primary-foreground:${t.primaryForeground};--ring:${t.ring};--accent:${t.accent};--accent-foreground:${t.accentForeground};`;
  return `:root:root{${block(tokens.light)}}:root.dark{${block(tokens.dark)}}`;
}
